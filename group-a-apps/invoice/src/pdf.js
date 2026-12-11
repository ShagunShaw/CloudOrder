import PDFDocument from 'pdfkit';

export function buildInvoicePdf({ orderId, totalAmount, currency }) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 50 });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc.fontSize(22).text('CloudOrder Invoice', { align: 'center' });
      doc.moveDown();
      doc.fontSize(12).text(`Order ID: ${orderId}`);
      doc.text(`Total: ${currency} ${Number(totalAmount).toLocaleString('en-IN')}`);
      doc.text('Tax: not included in this demo');
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}