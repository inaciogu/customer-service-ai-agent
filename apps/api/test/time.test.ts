import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

jest.mock('../src/config/env', () => ({ __esModule: true, default: {} }));

import { localDate, zonedTimeToUtc } from '../src/utils/time';

const iso = (date: string, time: string, zone?: string) =>
  zonedTimeToUtc(date, time, zone).toISOString();

test('10:00 in the default São Paulo zone is 13:00Z', () => {
  expect(iso('2026-03-10', '10:00')).toBe('2026-03-10T13:00:00.000Z');
});

test('conversion follows daylight saving time', () => {
  expect(iso('2026-01-15', '10:00', 'America/New_York')).toBe('2026-01-15T15:00:00.000Z');
  expect(iso('2026-07-15', '10:00', 'America/New_York')).toBe('2026-07-15T14:00:00.000Z');
  // 02:30 does not exist on the spring-forward day and moves forward.
  expect(iso('2026-03-08', '02:30', 'America/New_York')).toBe('2026-03-08T07:30:00.000Z');
  // 01:30 happens twice on the fall-back day and resolves to the first.
  expect(iso('2026-11-01', '01:30', 'America/New_York')).toBe('2026-11-01T05:30:00.000Z');
});

test('calendar days are computed in the business zone', () => {
  expect(localDate(new Date('2026-03-10T01:00:00Z'))).toBe('2026-03-09');
  expect(localDate(zonedTimeToUtc('2026-03-10', '12:00'))).toBe('2026-03-10');
});

test('malformed values give an invalid date', () => {
  expect(zonedTimeToUtc('amanhã', '10:00').getTime()).toBeNaN();
  expect(zonedTimeToUtc('2026-03-10', 'dez').getTime()).toBeNaN();
});

test('the result does not depend on the server zone', () => {
  // Jest cannot change its own process zone, so run the compiled module in child processes.
  const source = readFileSync(path.join(__dirname, '../src/utils/time.ts'), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const script = `const exports = {}; const require = () => ({ default: {} });
    ${compiled}
    process.stdout.write(exports.zonedTimeToUtc('2026-03-10', '10:00').toISOString());`;
  for (const TZ of ['UTC', 'Asia/Tokyo', 'America/New_York', 'Pacific/Auckland']) {
    const result = execFileSync(process.execPath, ['-e', script], {
      env: { ...process.env, TZ },
    }).toString();
    expect(result).toBe('2026-03-10T13:00:00.000Z');
  }
});
