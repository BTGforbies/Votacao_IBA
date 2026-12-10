import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { schema, summarySchema, securitySchema } from './schema.mjs';

const sql = schema.map((statement) => `${statement};`).join('\n--> statement-breakpoint\n') + '\n';
const file = 'drizzle/0000_voting.sql';
mkdirSync('drizzle/meta', { recursive: true });
if (existsSync(file) && readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== sql) throw new Error('A migração inicial é imutável. Crie uma nova migração para alterar o banco.');
if (!existsSync(file)) {
  writeFileSync(file, sql);
  writeFileSync('drizzle/meta/_journal.json', JSON.stringify({ version: '7', dialect: 'sqlite', entries: [{ idx: 0, version: '6', when: 1796616000000, tag: '0000_voting', breakpoints: true }] }, null, 2) + '\n');
}
const summarySql = summarySchema.map((statement) => `${statement};`).join('\n--> statement-breakpoint\n') + '\n';
const summaryFile = 'drizzle/0001_incremental_results.sql';
if (existsSync(summaryFile) && readFileSync(summaryFile, 'utf8').replace(/\r\n/g, '\n') !== summarySql) throw new Error('A migração de apuração é imutável. Crie uma nova migração para alterar o banco.');
if (!existsSync(summaryFile)) {
  writeFileSync(summaryFile, summarySql);
  const journalFile = 'drizzle/meta/_journal.json';
  const journal = JSON.parse(readFileSync(journalFile, 'utf8'));
  journal.entries.push({ idx: 1, version: '6', when: Date.now(), tag: '0001_incremental_results', breakpoints: true });
  writeFileSync(journalFile, JSON.stringify(journal, null, 2) + '\n');
}
const securitySql = securitySchema.map((statement) => `${statement};`).join('\n--> statement-breakpoint\n') + '\n';
const securityFile = 'drizzle/0002_security.sql';
if (existsSync(securityFile) && readFileSync(securityFile, 'utf8').replace(/\r\n/g, '\n') !== securitySql) throw new Error('A migração de segurança é imutável. Crie uma nova migração para alterar o banco.');
if (!existsSync(securityFile)) {
  writeFileSync(securityFile, securitySql);
  const journalFile = 'drizzle/meta/_journal.json';
  const journal = JSON.parse(readFileSync(journalFile, 'utf8'));
  journal.entries.push({ idx: 2, version: '6', when: Date.now(), tag: '0002_security', breakpoints: true });
  writeFileSync(journalFile, JSON.stringify(journal, null, 2) + '\n');
}
console.log('Esquema de votação preparado.');
