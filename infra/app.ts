#!/usr/bin/env node
import 'source-map-support/register';
import * as cdk from 'aws-cdk-lib';
import { JobAgentStack } from './stack';

const app = new cdk.App();

new JobAgentStack(app, 'JobAgentStack', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? 'us-east-1',
  },
  tags: {
    Project: 'job-agent',
    Environment: 'production',
  },
});
