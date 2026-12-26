import { build } from 'esbuild';
import SwaggerParser from '@apidevtools/swagger-parser';
import { readFile, writeFile } from 'node:fs/promises';
const result=await build({entryPoints:['src/openapi.ts'],platform:'node',format:'esm',bundle:true,write:false});
const {openapi}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));
const content=JSON.stringify(openapi,null,2)+'\n';
// Parser mutates its input; validate a detached copy.
await SwaggerParser.validate(JSON.parse(content));
if(process.argv.includes('--check')) {
  if(await readFile('docs/openapi.json','utf8')!==content) throw new Error('OpenAPI snapshot is stale. Run npm run openapi:export.');
} else await writeFile('docs/openapi.json',content);
console.log('OpenAPI contract validated.');
