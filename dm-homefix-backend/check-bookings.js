const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: 'postgresql://dm_user:dm_pass@localhost:5432/booking_db'
    }
  }
});

async function main() {
  console.log('\n=== ALL BOOKINGS ===\n');
  const bookings = await prisma.booking.findMany({
    orderBy: { createdAt: 'desc' }
  });
  
  console.log(`Total bookings: ${bookings.length}\n`);
  
  bookings.forEach((b, i) => {
    console.log(`${i + 1}. ID: ${b.id}`);
    console.log(`   Service: ${b.serviceCategoryId}`);
    console.log(`   Problem: ${b.problemDescription}`);
    console.log(`   Location: ${b.location}`);
    console.log(`   Status: ${b.status}`);
    console.log(`   Customer: ${b.customerId}`);
    console.log(`   Technician: ${b.technicianId || 'None'}`);
    console.log(`   Created: ${b.createdAt}`);
    console.log('');
  });
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
