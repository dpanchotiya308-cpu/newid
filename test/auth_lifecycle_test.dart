import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:flutter_application_1/Resources/profile_data_store.dart';
import 'package:flutter_application_1/services/api_client.dart';
import 'package:flutter_application_1/services/auth_service.dart';

void main() {
  setUp(() {
    ApiClient.instance.baseUrl = 'https://subsetu-backend.onrender.com/api';
    ApiClient.instance.clearSession();
    SupplierDataStore.reset();
    BusinessDataStore.reset();
  });

  test('Business register -> logout -> re-login (same & mixed-case email) -> wrong password -> Supplier login', () async {
    final users = <String, Map<String, dynamic>>{};
    final observedAuthHeaders = <String, String?>{};
    var tokenCounter = 0;

    final mockClient = MockClient((request) async {
      observedAuthHeaders['${request.method} ${request.url.path}'] =
          request.headers['Authorization'];

      if (request.method == 'POST' && request.url.path.endsWith('/auth/register')) {
        final body = jsonDecode(request.body) as Map<String, dynamic>;
        final email = body['email'].toString().trim().toLowerCase();
        final password = body['password'].toString();
        final role = body['role'].toString();

        if (users.containsKey(email)) {
          return http.Response(jsonEncode({'error': 'Email is already registered'}), 409);
        }

        final user = <String, dynamic>{
          'id': 'user-${users.length + 1}',
          'email': email,
          'password': password,
          'role': role,
          'full_name': body['fullName'] ?? 'User',
          if (role == 'workshop')
            'workshopProfile': {
              'workshop_name': body['workshopName'] ?? 'Workshop',
              'owner_name': body['ownerName'] ?? 'Owner',
              'machine_capabilities': body['machineCapabilities'] ?? ['CNC'],
            },
          if (role == 'supplier')
            'supplierProfile': {
              'company_name': body['companyName'] ?? 'Supplier Co',
            },
        };
        users[email] = user;
        tokenCounter++;
        return http.Response(
          jsonEncode({'token': 'jwt-token-$tokenCounter', 'user': user}),
          201,
        );
      }

      if (request.method == 'POST' && request.url.path.endsWith('/auth/login')) {
        final body = jsonDecode(request.body) as Map<String, dynamic>;
        final email = body['email'].toString().trim().toLowerCase();
        final password = body['password'].toString();
        final role = body['role']?.toString();
        final user = users[email];

        if (user == null || user['password'] != password) {
          return http.Response(jsonEncode({'error': 'Invalid email or password'}), 401);
        }
        if (role != null && user['role'] != role) {
          return http.Response(
            jsonEncode({'error': 'Account is registered as ${user['role']}, not $role'}),
            403,
          );
        }
        tokenCounter++;
        return http.Response(
          jsonEncode({'token': 'jwt-token-$tokenCounter', 'user': user}),
          200,
        );
      }

      if (request.method == 'POST' && request.url.path.endsWith('/auth/logout')) {
        return http.Response(jsonEncode({'message': 'Logged out successfully'}), 200);
      }

      if (request.method == 'GET' && request.url.path.endsWith('/orders')) {
        final auth = request.headers['Authorization'];
        if (auth == null || !auth.startsWith('Bearer jwt-token-')) {
          return http.Response(jsonEncode({'error': 'Authentication required'}), 401);
        }
        return http.Response(jsonEncode({'orders': []}), 200);
      }

      return http.Response(jsonEncode({'error': 'Not found'}), 404);
    });

    await http.runWithClient(() async {
      final auth = AuthService();

      // 1. Register new Business (workshop) account
      await auth.register(
        email: 'NewBiz@Example.com',
        password: 'Password123',
        role: 'workshop',
        fullName: 'Biz Owner',
        workshopName: 'Precision CNC',
        ownerName: 'Biz Owner',
        machineCapabilities: ['CNC', 'Laser'],
      );
      expect(ApiClient.instance.isAuthenticated, isTrue);
      expect(ApiClient.instance.currentRole, 'workshop');
      expect(ApiClient.instance.token, 'jwt-token-1');
      expect(BusinessDataStore.current.value.workshopName, 'Precision CNC');
      expect(observedAuthHeaders['POST /api/auth/register'], isNull);

      // 2. Logout clears token, user, and cached BusinessDataStore
      await auth.logout();
      expect(ApiClient.instance.isAuthenticated, isFalse);
      expect(ApiClient.instance.token, isNull);
      expect(ApiClient.instance.currentUser, isNull);
      expect(BusinessDataStore.current.value.email, 'excelmachinery@gmail.com');

      // 3. Protected endpoint fails with 401 after logout
      await expectLater(
        () => ApiClient.instance.get('/orders'),
        throwsA(isA<ApiException>().having((e) => e.statusCode, 'statusCode', 401)),
      );

      // 4. Re-login with same Business credentials (and mixed-case email)
      await auth.login(
        email: '  newbiz@example.com ',
        password: 'Password123',
        role: 'workshop',
      );
      expect(ApiClient.instance.isAuthenticated, isTrue);
      expect(ApiClient.instance.currentRole, 'workshop');
      expect(ApiClient.instance.token, 'jwt-token-2');
      expect(observedAuthHeaders['POST /api/auth/login'], isNull);

      // 5. Protected endpoint succeeds with fresh token
      final ordersRes = await ApiClient.instance.get('/orders');
      expect(ordersRes['orders'], isA<List>());
      expect(observedAuthHeaders['GET /api/orders'], 'Bearer jwt-token-2');

      // 6. Wrong password returns 401 and does not leak previous session
      await expectLater(
        () => auth.login(
          email: 'newbiz@example.com',
          password: 'WrongPassword',
          role: 'workshop',
        ),
        throwsA(isA<ApiException>().having((e) => e.statusCode, 'statusCode', 401)),
      );
      expect(ApiClient.instance.isAuthenticated, isFalse);

      // 7. Supplier register -> logout -> login remains functional
      await auth.register(
        email: 'sup@example.com',
        password: 'Password123',
        role: 'supplier',
        fullName: 'Sup User',
        companyName: 'Sup Metals',
      );
      expect(ApiClient.instance.currentRole, 'supplier');
      expect(SupplierDataStore.current.value.companyName, 'Sup Metals');

      await auth.logout();
      expect(ApiClient.instance.isAuthenticated, isFalse);

      await auth.login(
        email: 'sup@example.com',
        password: 'Password123',
        role: 'supplier',
      );
      expect(ApiClient.instance.isAuthenticated, isTrue);
      expect(ApiClient.instance.currentRole, 'supplier');
    }, () => mockClient);
  });
}
