import '../src/config.js';
import { execSync } from 'node:child_process';

execSync('npx prisma migrate deploy', { stdio: 'inherit' });
process.exit(0);