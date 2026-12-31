import fs from 'node:fs';
import path from 'node:path';

export interface GradioGenerateInput {
  spaceUrl: string;
  apiKey?: string;
  endpoint?: string;
  prompt: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
  steps?: number;
  seed?: number;
  refFilePaths?: string[];
  signal?: AbortSignal;
}

export interface GradioGenerateResult {
  bytes: Buffer;
  ext: string;
  mimeType: string;
  kind: 'image' | 'video';
  usedEndpoint: string;
}

export interface GradioInspectResult {
  origin: string;
  apiPrefix: string;
  routes: string[];
  autoImageRoute: string | null;
  autoTextRoute: string | null;
}

export function normalizeSpaceOrigin(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  const m = trimmed.match(/^https?:\/\/huggingface\.co\/spaces\/([^/]+)\/([^/?#]+)/i);
  if (m) {
    const owner = m[1].toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const name = m[2].toLowerCase().replace(/[^a-z0-9-]/g, '-');
    return `https://${owner}-${name}.hf.space`;
  }
  return trimmed;
}

function pickClosestSizeEnum(enumValues: string[], width: number, height: number): string {
  const targetRatio = (width || 1024) / (height || 1024);
  let best = enumValues[0];
  let bestDiff = Infinity;
  for (const val of enumValues) {
    const m = String(val).match(/(\d+)\s*x\s*(\d+)/i);
    if (!m) continue;
    const diff = Math.abs(Number(m[1]) / Number(m[2]) - targetRatio);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = val;
    }
  }
  return best;
}

function mimeForFile(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.mp4') return 'video/mp4';
  if (ext === '.webm') return 'video/webm';
  return 'image/png';
}

function pickAutoRoute(endpoints: Record<string, any>, hasRefs: boolean): string | null {
  const keys = Object.keys(endpoints);
  if (keys.length === 0) return null;
  const acceptsImage = (spec: any) =>
    Array.isArray(spec?.parameters) &&
    spec.parameters.some((p: any) => {
      const n = String(p?.parameter_name ?? '').toLowerCase();
      const comp = String(p?.component ?? '').toLowerCase();
      return n === 'input_image' || n === 'image' || comp === 'image' || comp === 'gallery';
    });
  return hasRefs
    ? (endpoints['/edit'] ? '/edit' : keys.find((k) => acceptsImage(endpoints[k])) ?? keys[0])
    : (endpoints['/generate'] ? '/generate' : keys.find((k) => !acceptsImage(endpoints[k])) ?? keys[0]);
}

async function fetchGradioInfo(origin: string, authHeaders: Record<string, string>, signal?: AbortSignal) {
  let apiPrefix = '/gradio_api';
  let infoRes = await fetch(`${origin}/gradio_api/info`, { headers: authHeaders, signal });
  if (!infoRes.ok) {
    apiPrefix = '';
    infoRes = await fetch(`${origin}/info`, { headers: authHeaders, signal });
  }
  if (!infoRes.ok) {
    const body = await infoRes.text().catch(() => '');
    throw new Error(`Endpoint info failed (${infoRes.status}): ${body.slice(0, 200) || infoRes.statusText}`);
  }
  const info = (await infoRes.json()) as any;
  const endpoints: Record<string, any> = info?.named_endpoints ?? {};
  return { apiPrefix, endpoints };
}

export async function inspectGradioEndpoints(
  spaceUrl: string,
  apiKey?: string,
  signal?: AbortSignal,
): Promise<GradioInspectResult> {
  const origin = normalizeSpaceOrigin(spaceUrl);
  if (!origin) throw new Error('Missing image/video endpoint URL.');
  const authHeaders: Record<string, string> = { 'ngrok-skip-browser-warning': 'true' };
  if (apiKey) authHeaders.Authorization = `Bearer ${apiKey}`;
  const { apiPrefix, endpoints } = await fetchGradioInfo(origin, authHeaders, signal);
  return {
    origin,
    apiPrefix,
    routes: Object.keys(endpoints),
    autoImageRoute: pickAutoRoute(endpoints, true),
    autoTextRoute: pickAutoRoute(endpoints, false),
  };
}

export async function runGradioGenerate(input: GradioGenerateInput): Promise<GradioGenerateResult> {
  const origin = normalizeSpaceOrigin(input.spaceUrl);
  if (!origin) throw new Error('Missing image/video endpoint URL.');

  const authHeaders: Record<string, string> = { 'ngrok-skip-browser-warning': 'true' };
  if (input.apiKey) authHeaders.Authorization = `Bearer ${input.apiKey}`;

  const { apiPrefix, endpoints } = await fetchGradioInfo(origin, authHeaders, input.signal);
  const keys = Object.keys(endpoints);
  if (keys.length === 0) throw new Error('Gradio endpoint exposed no named API routes.');

  const hasRefs = (input.refFilePaths?.length ?? 0) > 0;
  const requested = input.endpoint
    ? (input.endpoint.startsWith('/') ? input.endpoint : `/${input.endpoint}`)
    : pickAutoRoute(endpoints, hasRefs) ?? keys[0];
  const chosenKey = endpoints[requested] ? requested : keys[0];
  const endpointSpec = endpoints[chosenKey];
  const actualName = chosenKey.replace(/^\/+/, '');

  // Upload ordered reference images
  const uploadedFiles: Array<{ path: string; meta: { _type: string } }> = [];
  for (const localPath of input.refFilePaths ?? []) {
    if (!fs.existsSync(localPath)) continue;
    const bytes = fs.readFileSync(localPath);
    const formData = new FormData();
    formData.append('files', new Blob([bytes], { type: mimeForFile(localPath) }), path.basename(localPath));
    const upRes = await fetch(`${origin}${apiPrefix}/upload`, {
      method: 'POST',
      headers: authHeaders,
      body: formData,
      signal: input.signal,
    });
    if (!upRes.ok) {
      throw new Error(`Reference upload failed (${upRes.status}): ${(await upRes.text()).slice(0, 200)}`);
    }
    const upJson = (await upRes.json()) as any;
    if (Array.isArray(upJson) && upJson[0]) {
      uploadedFiles.push({ path: upJson[0], meta: { _type: 'gradio.FileData' } });
    }
  }

  const params: any[] = Array.isArray(endpointSpec?.parameters) ? endpointSpec.parameters : [];
  const isSingleImageParam = (param: any) => {
    const pName = String(param?.parameter_name ?? '').toLowerCase();
    const comp = String(param?.component ?? '').toLowerCase();
    return pName === 'input_image' || pName === 'image' || comp === 'image';
  };
  const singleCount = params.filter(isSingleImageParam).length;
  let nextIdx = 0;
  const galleryFiles = uploadedFiles.slice(singleCount);
  const w = Number(input.width) || 1024;
  const h = Number(input.height) || 1024;
  const steps = Number(input.steps) || 8;
  const seed = Number.isFinite(Number(input.seed)) ? Number(input.seed) : -1;

  const dataArgs = params.map((param) => {
    const pName = String(param?.parameter_name ?? '').toLowerCase();
    const label = String(param?.label ?? '').toLowerCase();
    const comp = String(param?.component ?? '').toLowerCase();

    if (pName === 'prompt' || (label.includes('prompt') && !label.includes('negative'))) {
      return input.prompt;
    }
    if (pName === 'negative_prompt' || label.includes('negative')) {
      return input.negativePrompt ?? '';
    }
    if (isSingleImageParam(param)) {
      if (nextIdx < uploadedFiles.length) return uploadedFiles[nextIdx++];
      return param.parameter_has_default ? param.parameter_default : null;
    }
    if (pName === 'extra_images' || pName === 'input_images_extra' || pName === 'images' || comp === 'gallery') {
      return galleryFiles.map((f) => ({ image: f, caption: null }));
    }
    if (pName === 'size' && Array.isArray(param?.type?.enum) && param.type.enum.length > 0) {
      return pickClosestSizeEnum(param.type.enum, w, h);
    }
    if (pName === 'width') return w;
    if (pName === 'height') return h;
    if (pName === 'steps' || pName === 'num_inference_steps') return steps;
    if (pName === 'seed') return seed >= 0 ? seed : (param.parameter_default ?? 0);
    if (pName === 'randomize_seed' || pName === 'randomize') return seed < 0;
    return param.parameter_has_default ? param.parameter_default : null;
  });

  const callRes = await fetch(`${origin}${apiPrefix}/call/${actualName}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({ data: dataArgs }),
    signal: input.signal,
  });
  if (!callRes.ok) {
    throw new Error(`Gradio call failed (${callRes.status}): ${(await callRes.text()).slice(0, 200)}`);
  }
  const { event_id: eventId } = (await callRes.json()) as { event_id?: string };
  if (!eventId) throw new Error('Gradio endpoint did not return event_id.');

  const streamRes = await fetch(`${origin}${apiPrefix}/call/${actualName}/${encodeURIComponent(eventId)}`, {
    method: 'GET',
    headers: authHeaders,
    signal: input.signal,
  });
  if (!streamRes.ok) {
    throw new Error(`Gradio stream failed (${streamRes.status}): ${(await streamRes.text()).slice(0, 200)}`);
  }

  const sseText = await streamRes.text();
  let currentEvent = '';
  let completeData: any = null;
  let errorData = '';
  for (const line of sseText.split(/\r?\n/)) {
    if (line.startsWith('event:')) {
      currentEvent = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      const payload = line.slice(5).trim();
      if (currentEvent === 'complete') {
        try {
          completeData = JSON.parse(payload);
        } catch {}
      } else if (currentEvent === 'error') {
        errorData = payload;
      }
    }
  }
  if (errorData) throw new Error(`Generation error: ${errorData.slice(0, 300)}`);

  const firstOut = Array.isArray(completeData) ? completeData[0] : null;
  const outputUrl: string | null =
    firstOut?.url ||
    firstOut?.video?.url ||
    (firstOut?.path ? `${origin}${apiPrefix}/file=${firstOut.path}` : null) ||
    (firstOut?.video?.path ? `${origin}${apiPrefix}/file=${firstOut.video.path}` : null);

  if (!outputUrl) {
    throw new Error('Endpoint returned no image or video output.');
  }

  if (outputUrl.startsWith('data:')) {
    const m = /^data:([^;]+);base64,(.+)$/.exec(outputUrl);
    if (!m) throw new Error('Invalid data URL returned by endpoint.');
    const mimeType = m[1];
    const isVid = mimeType.startsWith('video/');
    return {
      bytes: Buffer.from(m[2], 'base64'),
      ext: isVid ? 'mp4' : 'png',
      mimeType,
      kind: isVid ? 'video' : 'image',
      usedEndpoint: chosenKey,
    };
  }

  const dlRes = await fetch(outputUrl, { headers: authHeaders, signal: input.signal });
  if (!dlRes.ok) throw new Error(`Failed to download output (${dlRes.status}).`);
  const contentType = dlRes.headers.get('content-type') || '';
  const isVid = contentType.startsWith('video/') || /\.(mp4|webm)(\?|$)/i.test(outputUrl);
  const ext = contentType.includes('webm') || outputUrl.toLowerCase().includes('.webm')
    ? 'webm'
    : isVid
      ? 'mp4'
      : contentType.includes('jpeg')
        ? 'jpg'
        : contentType.includes('webp')
          ? 'webp'
          : 'png';
  return {
    bytes: Buffer.from(await dlRes.arrayBuffer()),
    ext,
    mimeType: isVid ? `video/${ext}` : `image/${ext === 'jpg' ? 'jpeg' : ext}`,
    kind: isVid ? 'video' : 'image',
    usedEndpoint: chosenKey,
  };
}
