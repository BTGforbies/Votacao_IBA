import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { categories } from './categories.js';

mkdirSync('dist/server', { recursive: true });
mkdirSync('dist/.openai', { recursive: true });
const source = readFileSync('worker.mjs', 'utf8').replace("import { categories } from './categories.js';", `const categories = ${JSON.stringify(categories)};`);
writeFileSync('dist/server/index.js', source);
copyFileSync('.openai/hosting.json', 'dist/.openai/hosting.json');
console.log('Serviço de votos compilado.');
