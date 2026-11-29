import '../models/work_order.dart';
import 'api_client.dart';

class OrderService {
  final ApiClient _client = ApiClient.instance;

  Future<List<WorkOrder>> fetchOrders({
    String? status,
    String? search,
    String sort = 'newest',
  }) async {
    final params = <String, String>{'sort': sort};
    if (status != null && status.isNotEmpty && status != 'all') {
      params['status'] = status;
    }
    if (search != null && search.trim().isNotEmpty) {
      params['search'] = search.trim();
    }
    final query = Uri(queryParameters: params).query;
    final data = await _client.get('/orders?$query');
    final list = data['orders'] as List? ?? [];
    return list
        .map((e) => WorkOrder.fromJson(e as Map<String, dynamic>))
        .toList();
  }

  Future<Map<String, dynamic>> fetchOrderDetails(String orderId) async {
    return _client.get('/orders/$orderId');
  }

  Future<WorkOrder> createOrder({
    String? workshopId,
    required String clientCompany,
    required String materialType,
    required String materialGrade,
    required String shape,
    required double lengthMm,
    required double widthMm,
    double diameterMm = 0,
    required int quantity,
    String tolerance = '±0.05 mm',
    String heatTreatment = 'Required',
    String machiningSpecs = '',
    double agreedRate = 0,
    String? expectedCompletionDate,
  }) async {
    final data = await _client.post(
      '/orders',
      body: {
        'workshopId': workshopId,
        'clientCompany': clientCompany,
        'materialType': materialType,
        'materialGrade': materialGrade,
        'shape': shape,
        'lengthMm': lengthMm,
        'widthMm': widthMm,
        'diameterMm': diameterMm,
        'quantity': quantity,
        'tolerance': tolerance,
        'heatTreatment': heatTreatment,
        'machiningSpecs': machiningSpecs,
        'agreedRate': agreedRate,
        'expectedCompletionDate': expectedCompletionDate,
      },
    );
    return WorkOrder.fromJson(data['order'] as Map<String, dynamic>);
  }

  Future<void> uploadBlueprint(
    String orderId,
    List<int> bytes,
    String fileName,
  ) async {
    await _client.uploadBytes(
      '/orders/$orderId/blueprint',
      bytes: bytes,
      fileName: fileName,
    );
  }

  Future<void> acceptOrder(String orderId) async {
    await _client.post('/orders/$orderId/accept');
  }

  Future<void> rejectOrder(String orderId, {String remarks = ''}) async {
    await _client.post('/orders/$orderId/reject', body: {'remarks': remarks});
  }

  Future<void> dispatchMaterial(
    String orderId,
    double issuedWeightKg, {
    String notes = '',
  }) async {
    await _client.post(
      '/production/$orderId/dispatch',
      body: {'issuedWeightKg': issuedWeightKg, 'notes': notes},
    );
  }

  Future<void> receiveMaterial(
    String orderId,
    double receivedWeightKg, {
    String notes = '',
  }) async {
    await _client.post(
      '/production/$orderId/receipt',
      body: {'receivedWeightKg': receivedWeightKg, 'notes': notes},
    );
  }

  Future<void> updateProductionStatus(
    String orderId,
    String stage, {
    String remarks = '',
    int? completedQuantity,
  }) async {
    await _client.patch(
      '/production/$orderId/status',
      body: {
        'stage': stage,
        'remarks': remarks,
        'completedQuantity': ?completedQuantity,
      },
    );
  }

  Future<Map<String, dynamic>> uploadPod(
    String orderId, {
    required List<int> bytes,
    required String fileName,
    required String stageType,
    String notes = '',
  }) async {
    return _client.uploadBytes(
      '/pod/$orderId',
      bytes: bytes,
      fileName: fileName,
      fields: {'stageType': stageType, 'notes': notes},
    );
  }

  Future<void> approvePod(String podId) async {
    await _client.post('/pod/$podId/approve');
  }

  Future<void> rejectPod(String podId, String remarks) async {
    await _client.post('/pod/$podId/reject', body: {'remarks': remarks});
  }

  Future<Map<String, dynamic>> logMaterialYield(
    String orderId, {
    required double issuedWeightKg,
    required double scrapWeightKg,
    required double usableOffcutWeightKg,
  }) async {
    return _client.post(
      '/ledger/$orderId',
      body: {
        'issuedWeightKg': issuedWeightKg,
        'receivedWeightKg': issuedWeightKg,
        'scrapWeightKg': scrapWeightKg,
        'usableOffcutWeightKg': usableOffcutWeightKg,
      },
    );
  }

  Future<Map<String, dynamic>> fetchLedger() async => _client.get('/ledger');

  Future<Map<String, dynamic>> fetchFinancialSummary() async =>
      _client.get('/financials/summary');

  Future<List<Map<String, dynamic>>> fetchVendorScorecards() async {
    final data = await _client.get('/reliability/workshops');
    return (data['scorecards'] as List? ?? []).cast<Map<String, dynamic>>();
  }

  Future<Map<String, dynamic>> fetchNotifications() async =>
      _client.get('/notifications');

  Future<void> markNotificationRead(String id) async {
    await _client.patch('/notifications/$id/read');
  }

  Future<void> markAllNotificationsRead() async {
    await _client.post('/notifications/mark-all-read');
  }

  Future<void> submitSupportTicket(String category, String message) async {
    await _client.post(
      '/support',
      body: {'category': category, 'message': message},
    );
  }
}
