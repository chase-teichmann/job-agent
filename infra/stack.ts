/**
 * job-agent AWS CDK Stack — Lambda edition
 *
 * Architecture:
 *   - RDS PostgreSQL db.t3.micro (free tier eligible, publicly accessible)
 *   - Lambda (NestJS API) + Lambda Function URL — replaces ECS + ALB
 *   - Lambda x3 (crawler, digest, stale-checker) triggered by EventBridge cron rules
 *   - S3 + CloudFront for React frontend; /api/* proxied to Lambda Function URL
 *   - Secrets Manager for DB credentials + API key
 *
 * Why Lambda over Fargate:
 *   - No ALB (~$16/month saved), no Fargate compute (~$6/month saved)
 *   - Lambda + Function URL is free within the always-free tier for personal use
 *   - EventBridge cron rules replace @nestjs/schedule — free for first 14M events/month
 *
 * Why RDS is publicly accessible:
 *   - Lambda outside VPC = free outbound internet for crawling (no NAT gateway cost)
 *   - Lambda inside VPC + NAT gateway = ~$32/month extra
 *   - RDS is secured by strong password (Secrets Manager) + SSL (rejectUnauthorized)
 *
 * Estimated monthly cost: ~$0.80/month (Secrets Manager only)
 *   - First 12 months: RDS free tier covers db.t3.micro + 20GB storage
 *   - After 12 months: +$13/month for RDS (~$14/month total)
 *
 * Pre-requisites:
 *   1. npm install -g aws-cdk
 *   2. cdk bootstrap
 *   3. cdk deploy
 *   4. After deploy: set API key value in Secrets Manager (see Outputs)
 *
 * Optional HTTPS domain:
 *   cdk deploy --context domainName=jobs.yourdomain.com --context certArn=arn:aws:acm:...
 */

import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as secretsManager from 'aws-cdk-lib/aws-secretsmanager';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import { Construct } from 'constructs';

export class JobAgentStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // ─── Config ──────────────────────────────────────────────────────────────
    const domainName = this.node.tryGetContext('domainName') as string | undefined;
    const certArn    = this.node.tryGetContext('certArn')    as string | undefined;

    // ─── Secrets ─────────────────────────────────────────────────────────────
    const dbSecret = new secretsManager.Secret(this, 'DbSecret', {
      secretName: 'job-agent/db-credentials',
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ username: 'postgres' }),
        generateStringKey: 'password',
        excludeCharacters: '/@" ',
      },
    });

    const apiKeySecret = new secretsManager.Secret(this, 'ApiKeySecret', {
      secretName: 'job-agent/api-key',
      description: 'x-api-key header value for the job-agent API',
    });

    // ─── VPC (minimal — only for RDS; Lambda runs outside VPC) ───────────────
    const vpc = new ec2.Vpc(this, 'JobAgentVpc', {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        { cidrMask: 24, name: 'Public', subnetType: ec2.SubnetType.PUBLIC },
      ],
    });

    // ─── RDS ─────────────────────────────────────────────────────────────────
    // Publicly accessible so Lambda (outside VPC) can connect without a NAT gateway.
    // Security: strong password from Secrets Manager + SSL (rejectUnauthorized: true).
    const dbSecurityGroup = new ec2.SecurityGroup(this, 'DbSG', {
      vpc,
      allowAllOutbound: false,
      description: 'Allow Postgres from internet (password + SSL enforced in app)',
    });
    dbSecurityGroup.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(5432));

    const db = new rds.DatabaseInstance(this, 'JobAgentDb', {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_16 }),
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T3, ec2.InstanceSize.MICRO),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroups: [dbSecurityGroup],
      credentials: rds.Credentials.fromSecret(dbSecret),
      databaseName: 'job_agent',
      allocatedStorage: 20,
      storageType: rds.StorageType.GP2,
      deletionProtection: true,
      backupRetention: cdk.Duration.days(7),
      multiAz: false,
      storageEncrypted: true,
      publiclyAccessible: true,
    });

    // ─── Lambda build (Docker — uses tsc to preserve TypeORM decorator metadata) ─
    // TypeORM entities require emitDecoratorMetadata which esbuild doesn't support,
    // so we compile inside Docker using tsc directly.
    const backendCode = lambda.Code.fromAsset('../backend', {
      assetHashType: cdk.AssetHashType.SOURCE,
      bundling: {
        image: cdk.DockerImage.fromRegistry('node:20-alpine'),
        command: [
          'sh', '-c',
          [
            'npm ci --silent',
            'npx tsc --project tsconfig.json',
            'cp -r dist /asset-output/',
            'cp package.json package-lock.json /asset-output/',
            'cd /asset-output && npm ci --omit=dev --silent',
          ].join(' && '),
        ],
        environment: { NODE_ENV: 'production' },
      },
    });

    const corsOrigin = domainName ? `https://${domainName}` : '';

    const commonEnv: Record<string, string> = {
      NODE_ENV: 'production',
      DB_SECRET_ARN: dbSecret.secretArn,
      API_KEY_SECRET_ARN: apiKeySecret.secretArn,
      DB_NAME: 'job_agent',
      JOB_FRESHNESS_HOURS: '72',
      JOB_STALE_DAYS: '14',
      MIN_MATCH_SCORE: '5',
      CORS_ORIGIN: corsOrigin,
    };

    // ─── API Lambda ───────────────────────────────────────────────────────────
    const apiLambda = new lambda.Function(this, 'ApiLambda', {
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: 'lambda.handler',
      code: backendCode,
      memorySize: 512,
      timeout: cdk.Duration.seconds(30),
      environment: commonEnv,
      description: 'job-agent NestJS API',
    });

    dbSecret.grantRead(apiLambda);
    apiKeySecret.grantRead(apiLambda);

    // Public Function URL — no IAM auth (app uses its own x-api-key guard)
    const apiUrl = apiLambda.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.NONE,
    });

    // ─── Cron Lambdas ─────────────────────────────────────────────────────────
    const crawlerLambda = new lambda.Function(this, 'CrawlerLambda', {
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: 'lambda-cron.crawlerHandler',
      code: backendCode,
      memorySize: 512,
      timeout: cdk.Duration.minutes(15),
      environment: commonEnv,
      description: 'job-agent crawler — runs every 5 hours',
    });
    dbSecret.grantRead(crawlerLambda);
    apiKeySecret.grantRead(crawlerLambda);

    const digestLambda = new lambda.Function(this, 'DigestLambda', {
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: 'lambda-cron.digestHandler',
      code: backendCode,
      memorySize: 512,
      timeout: cdk.Duration.seconds(60),
      environment: commonEnv,
      description: 'job-agent digest — daily at 8am UTC',
    });
    dbSecret.grantRead(digestLambda);
    apiKeySecret.grantRead(digestLambda);

    const staleCheckerLambda = new lambda.Function(this, 'StaleCheckerLambda', {
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: 'lambda-cron.staleCheckerHandler',
      code: backendCode,
      memorySize: 512,
      timeout: cdk.Duration.minutes(5),
      environment: commonEnv,
      description: 'job-agent stale-checker — daily at 6am UTC',
    });
    dbSecret.grantRead(staleCheckerLambda);
    apiKeySecret.grantRead(staleCheckerLambda);

    // ─── EventBridge cron rules ───────────────────────────────────────────────
    new events.Rule(this, 'CrawlerSchedule', {
      schedule: events.Schedule.cron({ minute: '0', hour: '*/5' }),
      targets: [new targets.LambdaFunction(crawlerLambda)],
      description: 'Trigger crawler Lambda every 5 hours',
    });

    new events.Rule(this, 'DigestSchedule', {
      schedule: events.Schedule.cron({ minute: '0', hour: '8' }),
      targets: [new targets.LambdaFunction(digestLambda)],
      description: 'Trigger digest Lambda daily at 8am UTC',
    });

    new events.Rule(this, 'StaleCheckerSchedule', {
      schedule: events.Schedule.cron({ minute: '0', hour: '6' }),
      targets: [new targets.LambdaFunction(staleCheckerLambda)],
      description: 'Trigger stale-checker Lambda daily at 6am UTC',
    });

    // ─── S3 + CloudFront (frontend) ────────────────────────────────────────────
    const siteBucket = new s3.Bucket(this, 'FrontendBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      encryption: s3.BucketEncryption.S3_MANAGED,
    });

    // Lambda Function URL domain: strip "https://" and trailing slash
    const fnUrlDomain = cdk.Fn.select(2, cdk.Fn.split('/', apiUrl.url));

    const apiOrigin = new origins.HttpOrigin(fnUrlDomain, {
      protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
    });

    const certificate = certArn
      ? acm.Certificate.fromCertificateArn(this, 'SiteCert', certArn)
      : undefined;

    const distribution = new cloudfront.Distribution(this, 'FrontendCDN', {
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
      },
      additionalBehaviors: {
        '/api/*': {
          origin: apiOrigin,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        },
      },
      domainNames: domainName ? [domainName] : undefined,
      certificate,
      defaultRootObject: 'index.html',
      errorResponses: [
        { httpStatus: 403, responseHttpStatus: 200, responsePagePath: '/index.html' },
        { httpStatus: 404, responseHttpStatus: 200, responsePagePath: '/index.html' },
      ],
    });

    // ─── Outputs ──────────────────────────────────────────────────────────────
    new cdk.CfnOutput(this, 'FrontendUrl', {
      value: `https://${distribution.distributionDomainName}`,
      description: 'CloudFront URL — set as VITE_API_URL in frontend build',
    });
    new cdk.CfnOutput(this, 'LambdaFunctionUrl', {
      value: apiUrl.url,
      description: 'Direct Lambda Function URL (bypass CloudFront for debugging)',
    });
    new cdk.CfnOutput(this, 'FrontendBucketName', {
      value: siteBucket.bucketName,
      description: 'S3 bucket — sync frontend build here: aws s3 sync dist/ s3://BUCKET',
    });
    new cdk.CfnOutput(this, 'CloudFrontDistributionId', {
      value: distribution.distributionId,
      description: 'Run invalidation after frontend deploy: aws cloudfront create-invalidation ...',
    });
    new cdk.CfnOutput(this, 'DbSecretArn', {
      value: dbSecret.secretArn,
      description: 'DB credentials secret ARN',
    });
    new cdk.CfnOutput(this, 'ApiKeySecretArn', {
      value: apiKeySecret.secretArn,
      description: 'Set key after deploy: aws secretsmanager put-secret-value --secret-id job-agent/api-key --secret-string \'{"key":"YOUR_KEY"}\'',
    });
  }
}
