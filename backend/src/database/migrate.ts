import { readdir, readFile } from 'fs/promises';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { sequelize } from '../config/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const migrationsDir = join(__dirname, '..', 'migrations');

const runMigrations = async (): Promise<void> => {
  await sequelize.authenticate();
  console.log('✅ Connected to PostgreSQL for migrations.');

  const files = (await readdir(migrationsDir))
    .filter((file) => file.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  for (const file of files) {
    const sqlPath = join(migrationsDir, file);
    const sql = await readFile(sqlPath, 'utf8');
    console.log(`▶️  Applying migration: ${file}`);
    await sequelize.query(sql);
  }

  console.log(`✅ Applied ${files.length} migration(s) successfully.`);
};

runMigrations()
  .then(async () => {
    await sequelize.close();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error('❌ Migration failed:', error);
    try {
      await sequelize.close();
    } catch {
      // ignore close errors
    }
    process.exit(1);
  });
