const bcrypt = require('bcryptjs');
const { getDb } = require('../db/database');
const { runMigrations } = require('../db/migrate');

// Fixed deterministic UUIDs for repeatable, idempotent seeding (is_demo = 1)
const DEMO_SUPPLIERS = [
  {
    id: '11111111-1111-4111-8111-111111111101',
    email: 'supplier1@subsetu.demo',
    fullName: 'Aarav Mehta',
    phone: '9825011101',
    companyName: 'Bharat Auto Gears Ltd',
    gstNumber: '24AABCB1234F1Z5',
    address: 'GIDC Phase II, Rajkot, Gujarat',
  },
  {
    id: '11111111-1111-4111-8111-111111111102',
    email: 'supplier2@subsetu.demo',
    fullName: 'Priya Deshmukh',
    phone: '9825011102',
    companyName: 'Shakti Drivetrain Systems Pvt Ltd',
    gstNumber: '27AAACS5678K1Z2',
    address: 'MIDC Chakan, Pune, Maharashtra',
  },
];

const DEMO_WORKSHOPS = [
  {
    id: '22222222-2222-4222-8222-222222222201',
    email: 'workshop1@subsetu.demo',
    ownerName: 'Dhruv Patel',
    phone: '9898022201',
    workshopName: 'Excel Machinery Pvt.Ltd',
    address: 'Plot 14, Shapar-Veraval, Rajkot',
    capabilities: ['CNC', 'Lathe', 'Laser'],
  },
  {
    id: '22222222-2222-4222-8222-222222222202',
    email: 'workshop2@subsetu.demo',
    ownerName: 'Ramesh Solanki',
    phone: '9898022202',
    workshopName: 'Precision CNC Works',
    address: 'Aji Industrial Area, Rajkot',
    capabilities: ['CNC', 'Fabrication'],
  },
  {
    id: '22222222-2222-4222-8222-222222222203',
    email: 'workshop3@subsetu.demo',
    ownerName: 'Kiran Joshi',
    phone: '9898022203',
    workshopName: 'Apex Lathe Hub',
    address: 'Bhosari MIDC, Pune',
    capabilities: ['Lathe', 'Manual Milling'],
  },
  {
    id: '22222222-2222-4222-8222-222222222204',
    email: 'workshop4@subsetu.demo',
    ownerName: 'Vikram Jadeja',
    phone: '9898022204',
    workshopName: 'Prime Auto Cutters',
    address: 'Metoda GIDC, Rajkot',
    capabilities: ['Laser', 'CNC', 'Lathe'],
  },
  {
    id: '22222222-2222-4222-8222-222222222205',
    email: 'workshop5@subsetu.demo',
    ownerName: 'Suresh Parmar',
    phone: '9898022205',
    workshopName: 'Navrang Fabrication & Milling',
    address: 'Vatva GIDC, Ahmedabad',
    capabilities: ['Fabrication', 'Manual Milling'],
  },
];

function seedDemoData(dbInstance) {
  const db = dbInstance || getDb();
  const passwordHash = bcrypt.hashSync('Demo@123', 10);

  db.exec('BEGIN;');
  try {
    // 1. Seed 2 Suppliers
    for (const s of DEMO_SUPPLIERS) {
      db.prepare(
        `INSERT OR IGNORE INTO users (id, email, password_hash, role, full_name, phone, is_verified, is_demo)
         VALUES (?, ?, ?, 'supplier', ?, ?, 1, 1)`
      ).run(s.id, s.email, passwordHash, s.fullName, s.phone);

      db.prepare(
        `INSERT OR IGNORE INTO supplier_profiles (id, user_id, company_name, gst_number, business_address, is_demo)
         VALUES (?, ?, ?, ?, ?, 1)`
      ).run(`sp-${s.id.slice(-4)}`, s.id, s.companyName, s.gstNumber, s.address);
    }

    // 2. Seed 5 Workshops
    for (const w of DEMO_WORKSHOPS) {
      db.prepare(
        `INSERT OR IGNORE INTO users (id, email, password_hash, role, full_name, phone, is_verified, is_demo)
         VALUES (?, ?, ?, 'workshop', ?, ?, 1, 1)`
      ).run(w.id, w.email, passwordHash, w.ownerName, w.phone);

      db.prepare(
        `INSERT OR IGNORE INTO workshop_profiles (id, user_id, workshop_name, owner_name, address, machine_capabilities, is_demo)
         VALUES (?, ?, ?, ?, ?, ?, 1)`
      ).run(`wp-${w.id.slice(-4)}`, w.id, w.workshopName, w.ownerName, w.address, JSON.stringify(w.capabilities));
    }

    // 3. Seed 14 Work Orders across statuses, materials, and workshops
    const stages = [
      'material_dispatched',
      'material_received',
      'cutting_in_progress',
      'ready_for_quality_assembly',
    ];
    const grades = ['EN-24', 'EN-8', 'SS-304', 'EN-D-20', 'Mild Steel'];
    const materials = ['Alloy Steel', 'Carbon Steel', 'Stainless Steel', 'Tool Steel', 'Mild Steel'];
    const shapes = ['Round', 'Hexagonal', 'Square', 'Flat'];

    for (let i = 1; i <= 14; i++) {
      const orderId = `33333333-3333-4333-8333-3333333333${String(i).padStart(2, '0')}`;
      const orderNum = `WO-2026-${String(i).padStart(3, '0')}`;
      const supplier = DEMO_SUPPLIERS[i % 2];
      const workshop = DEMO_WORKSHOPS[(i - 1) % DEMO_WORKSHOPS.length];
      const stage = stages[(i - 1) % stages.length];
      const acceptance = i === 13 ? 'pending' : i === 14 ? 'rejected' : 'accepted';
      const qty = 20 + i * 5;
      const completedQty = stage === 'ready_for_quality_assembly' ? qty : 0;
      const completedAt = stage === 'ready_for_quality_assembly' ? '2026-02-20T14:00:00.000Z' : null;
      const expectedDate = i === 12 ? '2026-02-18T18:00:00.000Z' : '2026-03-05T18:00:00.000Z';

      db.prepare(
        `INSERT OR IGNORE INTO work_orders (
          id, order_number, supplier_id, workshop_id, client_company,
          material_type, material_grade, shape, length_mm, width_mm, diameter_mm,
          quantity, completed_quantity, tolerance, heat_treatment, machining_specs,
          agreed_rate, acceptance_status, production_status, expected_completion_date, completed_at, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(
        orderId,
        orderNum,
        supplier.id,
        workshop.id,
        supplier.companyName,
        materials[i % materials.length],
        grades[i % grades.length],
        shapes[i % shapes.length],
        45.32 + i * 3,
        20 + (i % 4) * 5,
        18 + (i % 3) * 4,
        qty,
        completedQty,
        '±0.05 mm',
        i % 2 === 0 ? 'Required' : 'Not Required',
        'Precision CNC turning & chamfering',
        125 + i * 10,
        acceptance,
        stage,
        expectedDate,
        completedAt
      );

      // Status history
      db.prepare(
        `INSERT OR IGNORE INTO order_status_history (id, order_id, stage, changed_by, remarks)
         VALUES (?, ?, ?, ?, ?)`
      ).run(`hist-${i}-1`, orderId, 'material_dispatched', supplier.id, 'Raw material dispatched to workshop');

      if (stage !== 'material_dispatched') {
        db.prepare(
          `INSERT OR IGNORE INTO order_status_history (id, order_id, stage, changed_by, remarks)
           VALUES (?, ?, ?, ?, ?)`
        ).run(`hist-${i}-2`, orderId, stage, workshop.id, `Updated to ${stage.replace(/_/g, ' ')}`);
      }

      // Material dispatch & receipt
      db.prepare(
        `INSERT OR IGNORE INTO material_dispatches (id, order_id, dispatched_by, issued_weight_kg, notes)
         VALUES (?, ?, ?, ?, ?)`
      ).run(`disp-${i}`, orderId, supplier.id, 150 + i * 10, 'Standard bar stock batch');

      if (stage !== 'material_dispatched') {
        db.prepare(
          `INSERT OR IGNORE INTO material_receipts (id, order_id, received_by, received_weight_kg, notes)
           VALUES (?, ?, ?, ?, ?)`
        ).run(`rcpt-${i}`, orderId, workshop.id, 150 + i * 10, 'Verified on shop-floor scale');
      }

      // PoD & Material Ledger for completed / in-progress orders
      if (stage === 'ready_for_quality_assembly' || stage === 'cutting_in_progress') {
        const podStatus = stage === 'ready_for_quality_assembly' ? 'approved' : 'pending';
        db.prepare(
          `INSERT OR IGNORE INTO proof_of_delivery (
            id, order_id, submitted_by, stage_type, photo_path, file_name, notes, approval_status, is_demo
          ) VALUES (?, ?, ?, 'finished_part', ?, ?, ?, ?, 1)`
        ).run(
          `pod-${i}`,
          orderId,
          workshop.id,
          '/uploads/pod/demo-placeholder.jpg',
          `order-${i}-pod.jpg`,
          'Finished cut parts batch photo',
          podStatus
        );

        const issued = 250.0;
        const offcut = 15.5;
        const scrap = 8.2;
        const finished = issued - offcut - scrap;
        db.prepare(
          `INSERT OR IGNORE INTO material_ledger (
            id, order_id, workshop_id, issued_weight_kg, received_weight_kg,
            finished_weight_kg, scrap_weight_kg, usable_offcut_weight_kg,
            yield_percentage, scrap_percentage, offcut_percentage,
            reconciliation_status, recorded_by, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'reconciled', ?, 1)`
        ).run(
          `led-${i}`,
          orderId,
          workshop.id,
          issued,
          issued,
          finished,
          scrap,
          offcut,
          Number(((finished / issued) * 100).toFixed(2)),
          Number(((scrap / issued) * 100).toFixed(2)),
          Number(((offcut / issued) * 100).toFixed(2)),
          workshop.id
        );
      }
    }

    // 4. Demo Notifications
    db.prepare(
      `INSERT OR IGNORE INTO notifications (id, recipient_id, order_id, type, title, body, is_read, is_demo)
       VALUES (?, ?, ?, 'new_order', 'New Order Received', 'Bharat Auto Gears Ltd assigned Order #WO-2026-001.', 0, 1)`
    ).run('notif-demo-1', DEMO_WORKSHOPS[0].id, '33333333-3333-4333-8333-333333333301');

    db.prepare(
      `INSERT OR IGNORE INTO notifications (id, recipient_id, order_id, type, title, body, is_read, is_demo)
       VALUES (?, ?, ?, 'pod_submitted', 'PoD Submitted', 'Excel Machinery Pvt.Ltd submitted finished part PoD for Order #WO-2026-004.', 0, 1)`
    ).run('notif-demo-2', DEMO_SUPPLIERS[0].id, '33333333-3333-4333-8333-333333333304');

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

if (require.main === module) {
  const db = getDb();
  runMigrations(db);
  seedDemoData(db);
  console.log('Demo data seeded idempotently.');
}

module.exports = { seedDemoData, DEMO_SUPPLIERS, DEMO_WORKSHOPS };
