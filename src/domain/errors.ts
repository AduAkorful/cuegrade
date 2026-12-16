export class AppError extends Error {
  constructor(
    public code: string,
    message: string,
    public retriable = false,
    public status = 400,
  ) {
    super(message);
  }
}
