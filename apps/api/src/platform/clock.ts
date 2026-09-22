import { Injectable } from '@nestjs/common';

/** The only place that asks what time it is, so that tests can decide. */
@Injectable()
export class Clock {
  now(): Date {
    return new Date();
  }
}
