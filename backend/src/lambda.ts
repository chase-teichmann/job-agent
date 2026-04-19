import 'reflect-metadata';
import { handle } from 'hono/aws-lambda';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { getDataSource } from './db';
import { createApp, buildServices } from './app';

const sm = new SecretsManagerClient({});

async function injectSecrets() {
  const dbArn  = process.env.DB_SECRET_ARN;
  const apiArn = process.env.API_KEY_SECRET_ARN;

  if (dbArn) {
    const { SecretString } = await sm.send(new GetSecretValueCommand({ SecretId: dbArn }));
    const s = JSON.parse(SecretString!);
    process.env.DB_HOST     = s.host;
    process.env.DB_PORT     = String(s.port);
    process.env.DB_USERNAME = s.username;
    process.env.DB_PASSWORD = s.password;
  }

  if (apiArn) {
    const { SecretString } = await sm.send(new GetSecretValueCommand({ SecretId: apiArn }));
    process.env.API_KEY = JSON.parse(SecretString!).key;
  }
}

// Cached across warm Lambda invocations
let cachedHandler: ReturnType<typeof handle>;

export const handler = async (event: any, context: any) => {
  if (!cachedHandler) {
    await injectSecrets();
    const ds       = await getDataSource();
    const services = buildServices(ds);
    cachedHandler  = handle(createApp(services));
  }
  return cachedHandler(event, context);
};
