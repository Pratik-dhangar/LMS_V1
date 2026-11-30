import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateMessage, validateEnvelope } from '../src/validators.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const fixturesDir = path.resolve(__dirname, '../fixtures');

describe('Protocol v1 Wire Validation & Fixture Tests', () => {
  const fixtureFiles = fs.readdirSync(fixturesDir).filter(f => f.endsWith('.json'));

    it('should have all protocol message fixtures', () => {
      expect(fixtureFiles.length).toBeGreaterThanOrEqual(13);
    });

    for (const file of fixtureFiles) {
      it(`validates fixture ${file} against envelope and typed schemas`, () => {
        const filePath = path.join(fixturesDir, file);
        const raw = fs.readFileSync(filePath, 'utf-8');
        const json = JSON.parse(raw);

        // Validate base envelope
        const env = validateEnvelope(json);
        expect(env.v).toBe(1);
        expect(env.ts).toBeGreaterThan(0);

        // Validate typed discriminated message
        const msg = validateMessage(json);
        const expectedType = file === 'view_info.json' ? 'ephemeral' : file.replace('.json', '');
        expect(msg.type).toBe(expectedType);

        if (file === 'view_info.json') {
          expect((msg.payload as { topic: string }).topic).toBe('view_info');
        }
      });
    }

    it('rejects stale revision updates', () => {
      const invalidUpdate = {
        v: 1,
        type: 'object_update',
        ts: Date.now(),
        payload: {
          id: 'obj_1',
          rev: -1, // Invalid negative rev
          patch: {},
        },
      };

      expect(() => validateMessage(invalidUpdate)).toThrow();
    });

    it('rejects invalid message versions', () => {
      const invalidEnvelope = {
        v: 2, // Unsupported version
        type: 'peer',
        ts: Date.now(),
        payload: {
          role: 'learner',
          state: 'admitted',
        },
      };

      expect(() => validateEnvelope(invalidEnvelope)).toThrow();
    });
  });
