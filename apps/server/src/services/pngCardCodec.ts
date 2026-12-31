const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface TavernCardData {
  name: string;
  description: string;
  personality: string;
  scenario: string;
  first_mes: string;
  mes_example: string;
  system_prompt: string;
  creator_notes: string;
  extra: Record<string, unknown>;
}

// Precomputed CRC32 table for PNG chunk encoding
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function normalizeCardJson(raw: any): TavernCardData {
  // Support both V2/V3 ({ spec, data: {...} }) and legacy V1 flat objects
  const d = raw?.data && typeof raw.data === 'object' ? raw.data : raw ?? {};
  const extra: Record<string, unknown> = {};
  const known = new Set([
    'name', 'description', 'personality', 'scenario',
    'first_mes', 'mes_example', 'system_prompt', 'creator_notes',
  ]);
  for (const [k, v] of Object.entries(d)) {
    if (!known.has(k)) extra[k] = v;
  }
  return {
    name: String(d.name ?? raw?.name ?? 'Unnamed').trim() || 'Unnamed',
    description: String(d.description ?? ''),
    personality: String(d.personality ?? ''),
    scenario: String(d.scenario ?? ''),
    first_mes: String(d.first_mes ?? ''),
    mes_example: String(d.mes_example ?? ''),
    system_prompt: String(d.system_prompt ?? ''),
    creator_notes: String(d.creator_notes ?? d.creatorcomment ?? ''),
    extra,
  };
}

/**
 * Extracts SillyTavern V3 (`ccv3`) or V2 (`chara`) character metadata from a PNG buffer.
 */
export function decodePngCard(pngBuf: Buffer): TavernCardData | null {
  if (pngBuf.length < 8 || !pngBuf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return null;
  }

  let offset = 8;
  let ccv3Payload: string | null = null;
  let charaPayload: string | null = null;

  while (offset + 8 <= pngBuf.length) {
    const length = pngBuf.readUInt32BE(offset);
    const type = pngBuf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > pngBuf.length) break;

    if (type === 'tEXt') {
      const chunkData = pngBuf.subarray(dataStart, dataEnd);
      const sep = chunkData.indexOf(0);
      if (sep !== -1) {
        const keyword = chunkData.subarray(0, sep).toString('latin1').toLowerCase();
        const text = chunkData.subarray(sep + 1).toString('latin1');
        if (keyword === 'ccv3') ccv3Payload = text;
        else if (keyword === 'chara') charaPayload = text;
      }
    }

    offset = dataEnd + 4; // skip 4-byte CRC
    if (type === 'IEND') break;
  }

  const chosen = ccv3Payload ?? charaPayload;
  if (!chosen) return null;

  try {
    const jsonStr = Buffer.from(chosen, 'base64').toString('utf8');
    return normalizeCardJson(JSON.parse(jsonStr));
  } catch {
    return null;
  }
}

/**
 * Embeds a SillyTavern V2 (`chara`) metadata chunk into a PNG buffer (stripping older chara/ccv3 chunks).
 */
export function encodePngCard(pngBuf: Buffer, card: TavernCardData): Buffer {
  if (pngBuf.length < 8 || !pngBuf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Invalid PNG buffer');
  }

  const v2Payload = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: card.name,
      description: card.description,
      personality: card.personality,
      scenario: card.scenario,
      first_mes: card.first_mes,
      mes_example: card.mes_example,
      system_prompt: card.system_prompt,
      creator_notes: card.creator_notes,
      ...card.extra,
    },
  };

  const b64 = Buffer.from(JSON.stringify(v2Payload), 'utf8').toString('base64');
  const textBody = Buffer.concat([Buffer.from('chara\0', 'latin1'), Buffer.from(b64, 'latin1')]);
  const textType = Buffer.from('tEXt', 'ascii');
  const textLen = Buffer.alloc(4);
  textLen.writeUInt32BE(textBody.length, 0);
  const textCrc = Buffer.alloc(4);
  textCrc.writeUInt32BE(crc32(Buffer.concat([textType, textBody])), 0);
  const newChunk = Buffer.concat([textLen, textType, textBody, textCrc]);

  const outChunks: Buffer[] = [PNG_SIGNATURE];
  let offset = 8;

  while (offset + 8 <= pngBuf.length) {
    const length = pngBuf.readUInt32BE(offset);
    const type = pngBuf.subarray(offset + 4, offset + 8).toString('ascii');
    const chunkEnd = offset + 8 + length + 4;
    if (chunkEnd > pngBuf.length) break;

    if (type === 'tEXt') {
      const data = pngBuf.subarray(offset + 8, offset + 8 + length);
      const sep = data.indexOf(0);
      const kw = sep !== -1 ? data.subarray(0, sep).toString('latin1').toLowerCase() : '';
      if (kw === 'chara' || kw === 'ccv3') {
        offset = chunkEnd;
        continue;
      }
    }

    if (type === 'IEND') {
      outChunks.push(newChunk);
    }
    outChunks.push(pngBuf.subarray(offset, chunkEnd));
    offset = chunkEnd;
    if (type === 'IEND') break;
  }

  return Buffer.concat(outChunks);
}
