const err = {
  description: 'Error',
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
};

export const spec = {
  openapi: '3.0.3',
  info: { title: 'CloudOrder: Inventory Service', version: '1.0.0', description: 'Products and atomic, idempotent stock reservation backed by Cosmos DB.' },
  tags: [{ name: 'Products' }, { name: 'Inventory' }, { name: 'Health' }],
  security: [{ bearerAuth: [] }], 
  paths: {
    '/health': { get: { tags: ['Health'], summary: 'Service and Cosmos health', responses: { 200: { description: 'ok' }, 503: { description: 'db_unavailable' } } } },
    '/products': {
      get: {
        tags: ['Products'],
        summary: 'List products with available stock',
        responses: { 200: { description: 'Products', content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Product' } } } } }, 503: err },
      },
    },
    '/inventory/reserve': {
      post: {
        tags: ['Inventory'],
        summary: 'Reserve stock (idempotent per orderId, ETag optimistic concurrency)',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Reserve' }, example: { orderId: 'demo-1', productId: 'laptop-101', quantity: 2 } } },
        },
        responses: { 200: { description: 'Reservation (Reserved)' }, 400: err, 404: err, 409: err, 503: err },
      },
    },
    '/inventory/release': {
      post: {
        tags: ['Inventory'],
        summary: 'Release a reservation (idempotent)',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Release' }, example: { orderId: 'demo-1' } } },
        },
        responses: { 200: { description: 'Reservation (Released)' }, 400: err, 404: err, 503: err },
      },
    },
  },
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } }, 
    schemas: {
      Product: {
        type: 'object',
        properties: { id: { type: 'string' }, name: { type: 'string' }, price: { type: 'number' }, currency: { type: 'string' }, available: { type: 'integer' } },
      },
      Reserve: {
        type: 'object',
        required: ['orderId', 'productId', 'quantity'],
        properties: { orderId: { type: 'string' }, productId: { type: 'string' }, quantity: { type: 'integer', minimum: 1, maximum: 100 } },
      },
      Release: { type: 'object', required: ['orderId'], properties: { orderId: { type: 'string' } } },
      Error: {
        type: 'object',
        properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } } } },
      },
    },
  },
};
