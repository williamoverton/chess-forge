// Invoke the stock Next CLI with the existing deployment's loopback defaults.
import nextEnv from '@next/env';
import { createRequire } from 'node:module';
const mode = process.argv[2];
nextEnv.loadEnvConfig(process.cwd(), mode === 'dev');
const cli = createRequire(import.meta.url).resolve('next/dist/bin/next');
const host = process.env.HOST || '127.0.0.1';
process.env.CHESS_FORGE_BIND_HOST = host;
process.argv = [process.execPath, cli, mode, '--hostname', host, '--port', process.env.PORT || '8787'];
await import(cli);
