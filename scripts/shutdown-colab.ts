import { prisma } from '../apps/server/src/db/client';
import { gatewayFetch, getGatewayTarget } from '../apps/server/src/routes/gpu';

try {
  const target = await getGatewayTarget();
  if (!target) {
    console.log('[Colab] No gateway URL configured — skipping shutdown.');
  } else {
    const res = await gatewayFetch(target, '/__colab_shutdown', { method: 'POST' }, 5000);
    if (res.ok) {
      console.log(`[Colab] Shutdown signal sent to ${target.url}`);
    } else {
      console.log(`[Colab] ${target.url} responded with HTTP ${res.status}`);
    }
  }
} catch (err: any) {
  console.log(`[Colab] Could not reach gateway (already stopped?): ${err?.message ?? err}`);
} finally {
  await prisma.$disconnect();
}
