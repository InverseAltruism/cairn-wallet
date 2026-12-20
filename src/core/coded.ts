// A refusal thrown with its machine code (WALLET-ERROR-CODES.md): the worker answers it with that code in place of
// INTERNAL (background.ts thrownCode), and the human text stays the error's message.
export class CodedError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "CodedError"; }
}
