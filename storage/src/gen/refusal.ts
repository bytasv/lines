/** An answer for the user, with the status it goes out under. */
export class GenRefusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
