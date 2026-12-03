const operators = ['+', '−', '×', '÷'] as const;
type Operator = typeof operators[number];
export type CalculatorState = {
  display: string;
  operand: number | null;
  operator: Operator | null;
  nextValue: boolean;
  history: string[];
  divideByZero: boolean;
};

export const calculatorKeys = ['C', '⌫', '±', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '0', '.', '='] as const;

const defaultState: CalculatorState = { display: '0', operand: null, operator: null, nextValue: false, history: [], divideByZero: false };
const isOperator = (value: unknown): value is Operator => operators.some((op) => op === value);

export function readCalculator(data?: Record<string, unknown>): CalculatorState {
  if (!data) return defaultState;
  const { display, operand, operator, nextValue, history, divideByZero } = data;
  return {
    display: typeof display === 'string' ? display : '0',
    operand: typeof operand === 'number' ? operand : null,
    operator: isOperator(operator) ? operator : null,
    nextValue: nextValue === true,
    history: Array.isArray(history) ? history.filter((entry): entry is string => typeof entry === 'string').slice(-8) : [],
    divideByZero: divideByZero === true,
  };
}

function calculate(a: number, b: number, operator: Operator): number | null {
  if (operator === '÷' && b === 0) return null;
  const result = operator === '+' ? a + b : operator === '−' ? a - b : operator === '×' ? a * b : a / b;
  return Math.round(result * 10000000) / 10000000;
}

export function pressCalculatorKey(current: CalculatorState, key: string): CalculatorState {
  if (!calculatorKeys.some((label) => label === key)) return current;
  if (key === 'C') return defaultState;
  const state = { ...current, divideByZero: false };
  if (/^\d$/.test(key) || key === '.') {
    const input = state.nextValue ? '0' : state.display;
    if (key === '.' && input.includes('.')) return state;
    if (input.length >= 13) return state;
    return { ...state, display: key !== '.' && input === '0' ? key : `${input}${key}`, nextValue: false };
  }
  if (key === '±') return { ...state, display: String(-Number(state.display)) };
  if (key === '⌫') return { ...state, display: state.display.replace(/.$/, '').replace(/^−$|^-$/, '') || '0' };
  const value = Number(state.display);
  if (isOperator(key)) {
    const operand = state.operator && state.operand !== null && !state.nextValue ? calculate(state.operand, value, state.operator) : value;
    if (operand === null) return { ...state, divideByZero: true, nextValue: true };
    return { ...state, display: String(operand), operand, operator: key, nextValue: true };
  }
  if (key === '=' && state.operator && state.operand !== null) {
    const result = calculate(state.operand, value, state.operator);
    if (result === null) return { ...state, divideByZero: true, nextValue: true };
    return { ...state, display: String(result), operand: null, operator: null, nextValue: true,
      history: [...state.history.slice(-7), `${state.operand} ${state.operator} ${state.display} = ${result}`] };
  }
  return state;
}
