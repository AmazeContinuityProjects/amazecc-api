import swaggerJsdoc from 'swagger-jsdoc';

const options: swaggerJsdoc.Options = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'AmazeCC API Documentation',
      version: '1.0.0',
      description: 'API documentation for the AmazeCC backend services.',
    },
    servers: [
      {
        url: 'https://api.amazecc.com',
        description: 'Production server',
      },
      {
        url: 'http://localhost:3000',
        description: 'Local server',
      },
    ],
  },
  // Scan all API routes in the app folder for JSDoc comments
  apis: ['./src/app/api/**/*.ts', './src/app/api/**/*.js'],
};

/**
 * The spec only depends on the source files, which are fixed for a running
 * process, but swagger-jsdoc re-globs and re-parses every API route on each
 * call. That took ~640ms median (2.5s p90) on the deployed instance and blocks
 * the event loop while it runs, so build it once per process.
 */
let cachedSpec: ReturnType<typeof swaggerJsdoc> | undefined;

export const getApiDocs = () => {
  return (cachedSpec ??= swaggerJsdoc(options));
};
