import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectDirectory = path.resolve(scriptDirectory, '..');
const stackName = process.env.STACK_NAME || 'actsix-deacon-care-system';
const templateFile = process.env.CLOUDFORMATION_TEMPLATE || 'cloudformation.yaml';
const s3Bucket = process.env.S3_BUCKET;
const s3Key = process.env.S3_KEY || 'site-lambda.zip';
const zipFile = path.join(projectDirectory, 'dist', 'site-lambda.zip');
const requiredEnvironmentVariables = [
  'GENERATION_API_KEY',
  'JWT_SECRET',
  'GMAIL_APP_PASSWORD',
  'GMAIL_FROM_ADDRESS'
];

function runAws(args, { captureOutput = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('aws', args, {
      cwd: projectDirectory,
      stdio: captureOutput ? ['ignore', 'pipe', 'pipe'] : 'inherit'
    });
    let stdout = '';
    let stderr = '';

    if (captureOutput) {
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', chunk => { stdout += chunk; });
      child.stderr.on('data', chunk => { stderr += chunk; });
    }

    child.on('error', reject);
    child.on('close', exitCode => {
      if (exitCode === 0) {
        resolve(captureOutput ? stdout.trim() : '');
        return;
      }

      const error = new Error(stderr.trim() || `aws ${args[0]} failed with exit code ${exitCode}`);
      error.exitCode = exitCode || 1;
      error.stderr = stderr;
      reject(error);
    });
  });
}

function validateEnvironment() {
  if (!s3Bucket) {
    throw new Error('S3_BUCKET is required.');
  }

  const missing = requiredEnvironmentVariables.filter(name => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(', ')}. Set them in your shell before deploying.`
    );
  }

  if (!existsSync(path.join(projectDirectory, templateFile))) {
    throw new Error(`CloudFormation template not found: ${templateFile}`);
  }

  if (!existsSync(zipFile)) {
    throw new Error('dist/site-lambda.zip not found. Build and package the application before deploying.');
  }
}

async function getStackStatus() {
  try {
    const status = await runAws([
      'cloudformation', 'describe-stacks',
      '--stack-name', stackName,
      '--query', 'Stacks[0].StackStatus',
      '--output', 'text'
    ], { captureOutput: true });
    return status && status !== 'None' ? status : null;
  } catch (error) {
    if (/does not exist/i.test(error.stderr || '')) {
      return null;
    }
    throw error;
  }
}

async function printRecentStackEvents() {
  try {
    await runAws([
      'cloudformation', 'describe-stack-events',
      '--stack-name', stackName,
      '--max-items', '30',
      '--output', 'table'
    ]);
  } catch (error) {
    console.error(`Could not retrieve stack events: ${error.message}`);
  }
}

async function waitForStack(waiter, description) {
  console.log(`Waiting for ${description}...`);
  try {
    await runAws(['cloudformation', 'wait', waiter, '--stack-name', stackName]);
  } catch (error) {
    console.error('Stack deployment did not complete. Recent stack events:');
    await printRecentStackEvents();
    throw error;
  }
}

async function deploy() {
  validateEnvironment();

  let stackStatus = await getStackStatus();
  if (stackStatus === 'ROLLBACK_COMPLETE') {
    console.log(`Stack ${stackName} is in ROLLBACK_COMPLETE; deleting before redeploy.`);
    await runAws(['cloudformation', 'delete-stack', '--stack-name', stackName]);
    await runAws(['cloudformation', 'wait', 'stack-delete-complete', '--stack-name', stackName]);
    stackStatus = null;
  }
  const stackExists = Boolean(stackStatus);

  console.log(`Uploading ${zipFile} to S3...`);
  let s3ObjectVersion = await runAws([
    's3api', 'put-object',
    '--bucket', s3Bucket,
    '--key', s3Key,
    '--body', zipFile,
    '--query', 'VersionId',
    '--output', 'text'
  ], { captureOutput: true });
  if (!s3ObjectVersion || s3ObjectVersion === 'None' || s3ObjectVersion === 'null') {
    s3ObjectVersion = 'null';
  }

  const parameters = [
    `S3BucketName=${s3Bucket}`,
    `S3ObjectVersion=${s3ObjectVersion}`,
    `PlanningCenterClientId=${process.env.PLANNING_CENTER_CLIENT_ID || ''}`,
    `PlanningCenterClientSecret=${process.env.PLANNING_CENTER_CLIENT_SECRET || ''}`,
    `OIDCDiscoveryUrl=${process.env.OIDC_DISCOVERY_URL || ''}`,
    `PlanningCenterApiUrl=${process.env.PLANNING_CENTER_API_URL || ''}`,
    `AllowedOrganizationId=${process.env.ALLOWED_ORGANIZATION_ID || ''}`,
    `AllowedFrameHost=${process.env.ALLOWED_FRAME_HOST || ''}`,
    `CustomDomainName=${process.env.CUSTOM_DOMAIN_NAME || ''}`,
    `CustomDomainCertificateArn=${process.env.CUSTOM_DOMAIN_CERT_ARN || ''}`,
    `GENERATIONAPIKEY=${process.env.GENERATION_API_KEY}`,
    `JWTSECRET=${process.env.JWT_SECRET}`,
    `GMAILAPPPASSWORD=${process.env.GMAIL_APP_PASSWORD}`,
    `GMAILFROMADDRESS=${process.env.GMAIL_FROM_ADDRESS}`
  ];

  console.log(`Deploying CloudFormation stack ${stackName}...`);
  try {
    await runAws([
      'cloudformation', 'deploy',
      '--stack-name', stackName,
      '--template-file', templateFile,
      '--parameter-overrides', ...parameters,
      '--capabilities', 'CAPABILITY_NAMED_IAM'
    ]);
  } catch (error) {
    console.error('CloudFormation deploy failed. Recent stack events:');
    await printRecentStackEvents();
    throw error;
  }

  await runAws([
    'cloudformation', 'describe-stacks',
    '--stack-name', stackName,
    '--query', 'Stacks[0].Outputs',
    '--output', 'table'
  ]);
  await waitForStack(
    stackExists ? 'stack-update-complete' : 'stack-create-complete',
    stackExists ? 'stack update' : 'stack creation'
  );

  const apiGatewayUrl = await runAws([
    'cloudformation', 'describe-stacks',
    '--stack-name', stackName,
    '--query', "Stacks[0].Outputs[?OutputKey=='ApiGatewayUrl'].OutputValue",
    '--output', 'text'
  ], { captureOutput: true });
  if (!apiGatewayUrl || apiGatewayUrl === 'None') {
    throw new Error('CloudFormation did not return ApiGatewayUrl.');
  }

  const apiUrl = new URL(apiGatewayUrl);
  const apiId = apiUrl.hostname.split('.')[0];
  if (!apiId || !apiUrl.hostname.includes('.execute-api.')) {
    throw new Error(`Could not extract API Gateway ID from ${apiGatewayUrl}.`);
  }

  const deploymentId = await runAws([
    'apigatewayv2', 'create-deployment',
    '--api-id', apiId,
    '--description', `deploy ${new Date().toISOString()}`,
    '--query', 'DeploymentId',
    '--output', 'text'
  ], { captureOutput: true });
  if (!deploymentId || deploymentId === 'None') {
    throw new Error(`API Gateway did not return a deployment ID for ${apiId}.`);
  }

  await runAws([
    'apigatewayv2', 'update-stage',
    '--api-id', apiId,
    '--stage-name', '$default',
    '--deployment-id', deploymentId
  ]);
  console.log(`Deployment complete. API: ${apiGatewayUrl}`);
}

deploy().catch(error => {
  console.error(`Deployment failed: ${error.message}`);
  process.exitCode = 1;
});
