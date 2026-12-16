export const LOGIN_PASSWORD_MAX_LENGTH = 1024;

export type LoginRequestPayload = {
  email: string;
  password: string;
  rememberMe: boolean;
};

export class LoginRequestValidationError extends Error {
  constructor() {
    super(`Password must be ${LOGIN_PASSWORD_MAX_LENGTH} characters or fewer.`);
    this.name = 'LoginRequestValidationError';
  }
}

export function createLoginRequestPayload(
  email: string,
  password: string,
  rememberMe = true,
): LoginRequestPayload {
  if (password.length > LOGIN_PASSWORD_MAX_LENGTH) {
    throw new LoginRequestValidationError();
  }

  return { email, password, rememberMe };
}
