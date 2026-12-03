import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

register(pathToFileURL(new URL('./ts-hooks.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')).href);
