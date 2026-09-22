import type { PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { AppError } from './problem';

/** Usage: `create(@Body(zod(hireSchema)) body: Hire)` */
export function zod<S extends z.ZodType>(schema: S): PipeTransform<unknown, z.output<S>> {
  return {
    transform(value) {
      const result = schema.safeParse(value);
      if (result.success) return result.data;
      throw AppError.invalid(
        'validation_failed',
        'Some fields need attention',
        result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    },
  };
}
