const { createEmailSender } = require('../src/lib/adapters/emailSender');

async function main() {
  const address = process.argv[2];
  if (!address) {
    console.log('invalid_arguments');
    process.exitCode = 1;
    return;
  }
  try {
    const sender = createEmailSender({ adapter: 'provider' });
    await sender.send({
      to: address,
      subject: 'Poshaak live email check',
      text: 'This is a manual Poshaak email delivery check.',
      queueMessageId: `manual:${Date.now()}`,
    });
    console.log('sent');
  } catch (error) {
    console.log(error.retryable ? 'retryable_error' : 'provider_error');
    process.exitCode = 1;
  }
}

main();
