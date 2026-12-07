import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, basename, resolve } from 'node:path';

export default function teardown() {
  const change = process.env.REVIEW_TEST_CHANGE;
  if (!change || dirname(change) !== resolve(tmpdir()) || !basename(change).startsWith('storybook-review-')) {
    throw new Error('Refusing cleanup of an unknown review fixture');
  }
  rmSync(change, { recursive: true });
}
