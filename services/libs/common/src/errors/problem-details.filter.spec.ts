import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ProblemDetailsFilter } from './problem-details.filter';
import { ProblemException } from './problem.exception';

describe('ProblemDetailsFilter', () => {
  const filter = new ProblemDetailsFilter();

  it('keeps the type and extensions of a ProblemException', () => {
    const problem = filter.toProblem(
      new ProblemException({
        type: '/problems/not-enough-tickets',
        title: 'Not enough tickets',
        status: 409,
        detail: 'Only 1 General ticket left',
        extensions: { available: 1 },
      }),
    );

    expect(problem).toEqual({
      type: '/problems/not-enough-tickets',
      title: 'Not enough tickets',
      status: 409,
      detail: 'Only 1 General ticket left',
      available: 1,
    });
  });

  it('reports Nest exceptions as about:blank with the validation messages', () => {
    const problem = filter.toProblem(
      new BadRequestException([
        'quantity must be positive',
        'eventId is required',
      ]),
    );

    expect(problem).toEqual({
      type: 'about:blank',
      title: 'Bad Request',
      status: 400,
      detail: 'quantity must be positive; eventId is required',
    });
  });

  it('leaves out a detail that only repeats the title', () => {
    expect(filter.toProblem(new NotFoundException()).detail).toBeUndefined();
  });

  it('hides the internals of unexpected errors', () => {
    const problem = filter.toProblem(
      new Error('connection string with password'),
    );

    expect(problem).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
    });
  });
});
