import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_application_1/Supplier/supplier_current_order.dart';
import 'package:flutter_application_1/Bussiness/business_order_details.dart';
import 'package:flutter_application_1/models/work_order.dart';

void main() {
  final sampleOrders = [
    WorkOrder(
      id: 'o1',
      orderNumber: 'WO-101',
      companyName: 'Bharat Auto Gears',
      workshopName: 'Precision CNC Works',
      materialType: 'Alloy Steel',
      materialGrade: 'EN-24',
      shape: 'Round',
      length: '120mm',
      quantity: 50,
      createdAt: DateTime(2026, 2, 10),
      expectedCompletionDate: DateTime(2026, 2, 20),
      productionStatus: 'material_dispatched',
    ),
    WorkOrder(
      id: 'o2',
      orderNumber: 'WO-102',
      companyName: 'Shakti Drivetrain Ltd',
      workshopName: 'Apex Lathe Hub',
      materialType: 'Stainless Steel',
      materialGrade: 'SS-304',
      shape: 'Hexagonal',
      length: '85mm',
      quantity: 30,
      createdAt: DateTime(2026, 2, 15),
      expectedCompletionDate: DateTime(2026, 2, 25),
      productionStatus: 'cutting_in_progress',
    ),
  ];

  testWidgets('CurrentOrder shows loading, then ListView.builder items, search, filter, and navigates to details',
      (WidgetTester tester) async {
    final completer = Completer<List<WorkOrder>>();
    await tester.pumpWidget(
      MaterialApp(
        home: SupplierCurrentOrderScreen(
          ordersLoader: () => completer.future,
        ),
      ),
    );

    // Loading state
    expect(find.byType(CircularProgressIndicator), findsOneWidget);

    completer.complete(sampleOrders);
    await tester.pumpAndSettle();

    // ListView.builder renders items
    expect(find.byType(ListView), findsWidgets);
    expect(find.text('#WO-102'), findsOneWidget);
    expect(find.text('#WO-101'), findsOneWidget);

    // Search by Order ID
    await tester.enterText(find.byType(TextField), 'WO-101');
    await tester.pumpAndSettle();
    expect(find.text('#WO-101'), findsOneWidget);
    expect(find.text('#WO-102'), findsNothing);

    // Clear search
    await tester.tap(find.byIcon(Icons.clear_rounded));
    await tester.pumpAndSettle();
    expect(find.text('#WO-102'), findsOneWidget);

    // Filter by Cutting status
    await tester.tap(find.text('Cutting'));
    await tester.pumpAndSettle();
    expect(find.text('#WO-102'), findsOneWidget);
    expect(find.text('#WO-101'), findsNothing);

    // Tap card to navigate to Order Details
    await tester.tap(find.text('#WO-102'));
    await tester.pumpAndSettle();
    expect(find.byType(BusinessOrderDetailsScreen), findsOneWidget);
    expect(find.text('Order #WO-102 Details'), findsOneWidget);
  });

  testWidgets('CurrentOrder shows error state and retry works',
      (WidgetTester tester) async {
    int attempts = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: SupplierCurrentOrderScreen(
          ordersLoader: () async {
            attempts++;
            if (attempts == 1) throw Exception('Network error');
            return sampleOrders;
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Retry'), findsOneWidget);
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('#WO-102'), findsOneWidget);
  });
}
