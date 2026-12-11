import { BlobServiceClient } from '@azure/storage-blob';
import { config } from '../config.js';
import { AppError } from '../errors.js';

export async function downloadInvoice(orderId) {
  try {
    const svc = BlobServiceClient.fromConnectionString(config.blob.connectionString);
    const blob = svc.getContainerClient(config.blob.container).getBlobClient(`invoice-${orderId}.pdf`);
    const res = await blob.download();
    return res.readableStreamBody;
  } catch (err) {
    if (err.statusCode === 404) throw new AppError(404, 'INVOICE_FILE_MISSING', 'Invoice file not found');
    console.error(err);
    throw new AppError(503, 'STORAGE_UNAVAILABLE', 'Could not read invoice storage');
  }
}