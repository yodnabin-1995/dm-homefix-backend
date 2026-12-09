const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

async function main() {
  console.log('\n=== ALL BOOKINGS IN DATABASE ===\n');
  const bookings = await prisma.booking.findMany({
    orderBy: { createdAt: 'desc' }
  });
  
  console.log(`Total bookings found: ${bookings.length}\n`);
  
  bookings.forEach((b, i) => {
    console.log(`${i + 1}. ${b.serviceCategoryId || 'No Service'}`);
    console.log(`   ID: ${b.id}`);
    console.log(`   Problem: ${b.problemDescription.substring(0, 50)}...`);
    console.log(`   Location: ${b.location}`);
    console.log(`   Status: ${b.status}`);
    console.log(`   Customer ID: ${b.customerId}`);
    console.log(`   Technician: ${b.technicianId || 'Not assigned'}`);
    console.log(`   Created: ${b.createdAt.toLocaleString()}`);
    console.log('');
  });
  
  console.log('\n=== TO DELETE ALL BOOKINGS ===');
  console.log('Run: npx prisma db execute --stdin <<< "DELETE FROM \\"Booking\\";"');
  console.log('\nOR in this directory run:');
  console.log('node delete-all-bookings.js');
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
