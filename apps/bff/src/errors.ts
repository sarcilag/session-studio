import type { ProblemDetails, ProblemType } from '@mcp/shared';

export class ApiProblem extends Error {
  constructor(readonly problem: ProblemDetails) {
    super(problem.detail);
    this.name = 'ApiProblem';
  }
}

export function problem(
  status: number,
  type: ProblemType,
  title: string,
  detail: string,
  extra: Partial<ProblemDetails> = {},
): ApiProblem {
  return new ApiProblem({ type, title, status, detail, ...extra });
}

export function isProblemDetails(value: unknown): value is ProblemDetails {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.type === 'string' &&
    typeof candidate.title === 'string' &&
    typeof candidate.detail === 'string' &&
    typeof candidate.status === 'number'
  );
}
