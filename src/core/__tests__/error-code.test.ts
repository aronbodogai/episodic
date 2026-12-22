import { errorCode } from '../error-code';

test('is stable, ignores numbers and tells errors apart', () => {
  expect(errorCode(new Error('no show 1396'))).toBe(errorCode(new Error('no show 42')));
  expect(errorCode(new Error('no show'))).not.toBe(errorCode(new TypeError('no show')));
  expect(errorCode(new Error('x'))).toMatch(/^E-[0-9A-Z]{7}$/);
});
