import type { BoardAction, BoardState } from '../../core/types';
export function apply(state: BoardState, a: BoardAction, now?: string): { state: BoardState; error?: undefined } | { error: string; state?: undefined };
import type { BoardQuestion } from '../../core/types';
export function lastOf(q: BoardQuestion): BoardQuestion;
export function pmAnswer(state: BoardState, id: string, text: string, now?: string): BoardState | null;
export function readCard(state: BoardState, id: string): BoardState;
