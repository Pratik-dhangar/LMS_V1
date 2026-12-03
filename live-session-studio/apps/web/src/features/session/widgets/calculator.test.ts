import { describe, expect, it } from 'vitest';
import { pressCalculatorKey, readCalculator } from './calculator';

const calculate = (...keys: string[]) => keys.reduce(pressCalculatorKey, readCalculator());

describe('shared calculator', () => {
  it('performs operations with rounding and history', () => {
    expect(calculate('.', '1', '+', '.', '2', '=').display).toBe('0.3');
    expect(calculate('7', '×', '8', '=').history).toEqual(['7 × 8 = 56']);
    expect(calculate('7', '−', '8', '=').display).toBe('-1');
  });

  it('handles division by zero and resets', () => {
    expect(calculate('7', '÷', '0', '=').divideByZero).toBe(true);
    expect(calculate('7', '÷', '0', '=', 'C')).toEqual(readCalculator());
  });

  it('continues a snapshot calculation and ignores unknown keys', () => {
    const saved = readCalculator({ display: '42', operand: 2, operator: '×', nextValue: false });
    expect(pressCalculatorKey(saved, '=').display).toBe('84');
    expect(pressCalculatorKey(saved, 'surprise')).toBe(saved);
  });
});
