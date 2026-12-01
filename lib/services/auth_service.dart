import '../Resources/profile_data_store.dart';
import 'api_client.dart';

class AuthService {
  final ApiClient _client = ApiClient.instance;

  Future<Map<String, dynamic>> login({
    required String email,
    required String password,
    required String role,
  }) async {
    _client.clearSession();
    final data = await _client.post(
      '/auth/login',
      body: {'email': email, 'password': password, 'role': role},
      includeAuth: false,
    );
    _applySession(data);
    return data;
  }

  Future<Map<String, dynamic>> register({
    required String email,
    required String password,
    required String role,
    String fullName = '',
    String phone = '',
    String companyName = '',
    String gstNumber = '',
    String businessAddress = '',
    String workshopName = '',
    String ownerName = '',
    String address = '',
    List<String> machineCapabilities = const [],
  }) async {
    _client.clearSession();
    final data = await _client.post(
      '/auth/register',
      body: {
        'email': email,
        'password': password,
        'role': role,
        'fullName': fullName,
        'phone': phone,
        'companyName': companyName,
        'gstNumber': gstNumber,
        'businessAddress': businessAddress,
        'workshopName': workshopName,
        'ownerName': ownerName,
        'address': address,
        'machineCapabilities': machineCapabilities,
      },
      includeAuth: false,
    );
    _applySession(data);
    return data;
  }

  Future<void> logout() async {
    try {
      if (_client.isAuthenticated) {
        await _client.post('/auth/logout');
      }
    } catch (_) {
      // Always clear local session even if the server request fails
    } finally {
      _client.clearSession();
      SupplierDataStore.reset();
      BusinessDataStore.reset();
    }
  }

  Future<Map<String, dynamic>> updateProfile(Map<String, dynamic> fields) async {
    final data = await _client.put('/auth/profile', body: fields);
    if (data['user'] is Map<String, dynamic>) {
      _client.currentUser = data['user'] as Map<String, dynamic>;
      _syncStores(_client.currentUser!);
    }
    return data;
  }

  Future<String?> forgotPassword(String email) async {
    final data = await _client.post(
      '/auth/forgot-password',
      body: {'email': email},
      includeAuth: false,
    );
    return data['devOtp']?.toString();
  }

  Future<bool> verifyOtp(String email, String code) async {
    final data = await _client.post(
      '/auth/verify-otp',
      body: {'email': email, 'code': code},
      includeAuth: false,
    );
    return data['verified'] == true;
  }

  Future<void> resetPassword(String email, String code, String newPassword) async {
    await _client.post(
      '/auth/reset-password',
      body: {'email': email, 'code': code, 'newPassword': newPassword},
      includeAuth: false,
    );
  }

  Future<void> changePassword(String currentPassword, String newPassword) async {
    await _client.post(
      '/auth/change-password',
      body: {'currentPassword': currentPassword, 'newPassword': newPassword},
    );
  }

  Future<List<Map<String, dynamic>>> fetchWorkshops() async {
    final data = await _client.get('/auth/workshops');
    final list = data['workshops'] as List? ?? [];
    return list.cast<Map<String, dynamic>>();
  }

  void _applySession(Map<String, dynamic> data) {
    _client.token = data['token']?.toString();
    final user = data['user'] as Map<String, dynamic>?;
    _client.currentUser = user;
    if (user != null) _syncStores(user);
  }

  void _syncStores(Map<String, dynamic> user) {
    final role = user['role']?.toString();
    if (role == 'supplier') {
      final sp = user['supplierProfile'] as Map<String, dynamic>?;
      SupplierDataStore.update(
        fullName: user['full_name']?.toString(),
        email: user['email']?.toString(),
        phoneNumber: user['phone']?.toString(),
        companyName: sp?['company_name']?.toString(),
      );
    } else if (role == 'workshop') {
      final wp = user['workshopProfile'] as Map<String, dynamic>?;
      final caps = (wp?['machine_capabilities'] as List?)
              ?.map((e) => e.toString())
              .toSet() ??
          {'CNC', 'Lathe'};
      BusinessDataStore.update(
        workshopName: wp?['workshop_name']?.toString(),
        ownerName: wp?['owner_name']?.toString(),
        email: user['email']?.toString(),
        phone: user['phone']?.toString(),
        machineCapabilities: caps,
      );
    }
  }
}
