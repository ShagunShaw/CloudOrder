const err = {
  description: 'Error',
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
};

export const spec = {
  openapi: '3.0.3',
  info: { title: 'CloudOrder: Order Service', version: '1.0.0', description: 'Order lifecycle, invoice retrieval and Event Grid callback.' },
  tags: [{ name: 'Orders' }, { name: 'Events' }, { name: 'Health' }],
  security: [{ bearerAuth: [] }],
  paths: {
    '/health': {
      get: { tags: ['Health'], summary: 'Service and database health', responses: { 200: { description: 'ok' }, 503: { description: 'db_unavailable' } } },
    },
    '/orders': {
      post: {
        tags: ['Orders'],
        summary: 'Place an order (reserves stock, confirms or rejects)',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreateOrder' },
              example: { productId: 'laptop-101', quantity: 2 },
            },
          },
        },
        responses: {
          201: { description: 'Order created (Confirmed, Rejected or Pending)', content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } },
          400: err,
          503: err,
        },
      },
    },
    '/orders/{id}': {
      get: {
        tags: ['Orders'],
        summary: 'Get order and invoice status',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { 200: { description: 'Order', content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } }, 400: err, 404: err },
      },
    },
    '/orders/{id}/invoice': {
      get: {
        tags: ['Orders'],
        summary: 'Download the invoice PDF (only when invoiceStatus is Ready)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { 200: { description: 'PDF', content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } } }, 404: err, 409: err },
      },
    },
    '/events/invoice': {
      post: {
        tags: ['Events'],
        summary: 'Event Grid webhook: InvoiceGenerated (idempotent)',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { type: 'array', items: { $ref: '#/components/schemas/GridEvent' } },
              example: [{ id: 'evt-demo-1', eventType: 'InvoiceGenerated', subject: 'orders/1', data: { orderId: 1 } }],
            },
          },
        },
        responses: { 200: { description: 'Accepted; duplicates are ignored' }, 400: err },
      },
    },
  },
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      CreateOrder: {
        type: 'object',
        required: ['productId', 'quantity'],
        properties: { productId: { type: 'string', example: 'laptop-101' }, quantity: { type: 'integer', minimum: 1, maximum: 100, example: 2 } },
      },
      Order: {
        type: 'object',
        properties: {
          id: { type: 'integer' }, productId: { type: 'string' }, quantity: { type: 'integer' },
          unitPrice: { type: 'string' }, totalAmount: { type: 'string' },
          status: { type: 'string', enum: ['Pending', 'Confirmed', 'Rejected', 'Cancelled'] },
          invoiceStatus: { type: 'string', enum: ['NotRequested', 'Pending', 'Ready', 'Failed'] },
          rejectReason: { type: 'string', nullable: true },
        },
      },
      GridEvent: {
        type: 'object',
        required: ['id', 'eventType', 'data'],
        properties: { id: { type: 'string' }, eventType: { type: 'string' }, subject: { type: 'string' }, data: { type: 'object' } },
      },
      Error: {
        type: 'object',
        properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } } } },
      },
    },
  },
};
