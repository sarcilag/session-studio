import { PROBLEM_TYPES, type ProblemDetails, type ProblemType } from '@mcp/shared';

/** Error that maps 1:1 to an RFC 9457 Problem Details response. */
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

export function validationProblem(
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string; code?: string }>,
): ApiProblem {
  return problem(
    422,
    PROBLEM_TYPES.validation,
    'Validation failed',
    'One or more fields are invalid.',
    {
      errors: issues.map((issue) => ({
        path: issue.path.map(String).join('.') || '(root)',
        message: issue.message,
        ...(issue.code ? { code: issue.code } : {}),
      })),
    },
  );
}
