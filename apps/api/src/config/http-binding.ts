export type HttpBinding = { port: number; host: string };

export function resolveHttpBinding(env: NodeJS.ProcessEnv): HttpBinding {
  const port = Number(env.PORT ?? env.API_PORT ?? 4000);
  const host = env.API_HOST ?? '0.0.0.0';
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be a valid TCP port.');
  }
  return { port, host };
}
