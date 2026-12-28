// Parse + normalize one block of file bytes off the main thread.
import { parentPort, workerData } from 'node:worker_threads';
import { DelimParser } from './parser.js';
import { makeMapper } from './normalize.js';

const mapRow = makeMapper(workerData.mapping);
const enc = new TextEncoder();

parentPort.on('message', ({ block, skipFirst }) => {
  const parser = new DelimParser(workerData.delimiter);
  const rows = [];
  parser.feed(new TextDecoder('utf-8').decode(block), rows);
  parser.end(rows);
  const lines = [];
  let total = 0;
  let invalid = 0;
  for (let i = skipFirst ? 1 : 0; i < rows.length; i++) {
    total++;
    const line = mapRow(rows[i]);
    if (line === null) invalid++;
    else lines.push(line);
  }
  const data = enc.encode(lines.join(''));
  parentPort.postMessage({ data, total, invalid, valid: lines.length }, [data.buffer]);
});
