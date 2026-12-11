import { BlobServiceClient } from '@azure/storage-blob';
import { getSecret } from './secrets.js';

const container = process.env.INVOICE_CONTAINER || 'invoices';
let containerClient = null;

async function getContainer() {
  if (!containerClient) {
    // const svc = BlobServiceClient.fromConnectionString(process.env.BLOB_CONNECTION_STRING);
    const svc = BlobServiceClient.fromConnectionString(await getSecret('blob-connection-string'));
    containerClient = svc.getContainerClient(container);
    await containerClient.createIfNotExists();
  }
  return containerClient;
}

export const blobName = (orderId) => `invoice-${orderId}.pdf`;

export async function uploadInvoice(orderId, buffer) {
  try {
    const c = await getContainer();
    const blob = c.getBlockBlobClient(blobName(orderId));
    await blob.uploadData(buffer, {
      blobHTTPHeaders: { blobContentType: 'application/pdf' },
    });
    return blob.url;
  } catch (err) {
    containerClient = null;
    throw err;
  }
}