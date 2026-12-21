export const LOGIN_PASSWORD_MAX_LENGTH = 1024;
export const REMEMBER_ME_DEFAULT = false;

export type LoginRequestPayload = {
  email: string;
  password: string;
  rememberMe: boolean;
};

export class LoginRequestValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LoginRequestValidationError';
  }
}

export function createLoginRequestPayload(
  email: string,
  password: string,
  rememberMe = REMEMBER_ME_DEFAULT,
): LoginRequestPayload {
  if (typeof password !== 'string') {
    throw new LoginRequestValidationError('Password must be provided as text.');
  }
  if (password.length > LOGIN_PASSWORD_MAX_LENGTH) {
    throw new LoginRequestValidationError(`Password must be ${LOGIN_PASSWORD_MAX_LENGTH} characters or fewer.`);
  }

  return { email, password, rememberMe };
}
