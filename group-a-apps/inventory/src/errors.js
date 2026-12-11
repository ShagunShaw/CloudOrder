import { log } from './logger.js';

export class AppError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function toAppError(err) {
  if (err instanceof AppError) return err;
  log.error(err);
  return new AppError(503, 'DEPENDENCY_ERROR', 'Inventory store unavailable');
}