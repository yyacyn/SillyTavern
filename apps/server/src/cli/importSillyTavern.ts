import path from 'node:path';
import { prisma } from '../db/client';
import { importFromSillyTavern } from '../services/stImporter';

const sourceDir = process.argv[2] || path.resolve('C:/SillyTavern/data/default-user');
console.log(`[Import] Reading SillyTavern data from: ${sourceDir}`);

try {
  const stats = await importFromSillyTavern(sourceDir);
  console.log('[Import] Complete:');
  console.log(JSON.stringify(stats, null, 2));
} finally {
  await prisma.$disconnect();
}
