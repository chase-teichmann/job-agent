import 'reflect-metadata';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { getDataSource } from './db';
import { buildServices } from './app';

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

async function getServices() {
  await injectSecrets();
  const ds = await getDataSource();
  return buildServices(ds);
}

export const crawlerHandler = async () => {
  const services = await getServices();
  await services.crawler.runCrawl();
};

export const digestHandler = async () => {
  const services = await getServices();
  await services.digest.sendDailyDigest();
};

export const staleCheckerHandler = async () => {
  const services = await getServices();
  await services.staleChecker.runStaleCheck();
};
