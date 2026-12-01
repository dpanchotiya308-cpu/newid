import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

class ApiException implements Exception {
  final int statusCode;
  final String message;

  const ApiException(this.statusCode, this.message);

  @override
  String toString() => message;
}

/// Centralized REST API client for SubSetu.
/// Configured at build time via --dart-define=API_BASE_URL=https://...
/// Development builds default to http://localhost:4000/api; release builds never fall back to localhost.
class ApiClient {
  static final ApiClient instance = ApiClient._();

  ApiClient._();

  static const String _envApiBaseUrl = String.fromEnvironment('API_BASE_URL');

  String baseUrl = _envApiBaseUrl.isNotEmpty
      ? _envApiBaseUrl
      : (kReleaseMode ? '' : 'http://localhost:4000/api');

  String? token;
  Map<String, dynamic>? currentUser;

  bool get isAuthenticated => token != null && token!.isNotEmpty;
  bool get isConfigured => baseUrl.trim().isNotEmpty;
  String? get currentRole => currentUser?['role']?.toString();
  String? get currentUserId => currentUser?['id']?.toString();

  Uri _buildUri(String path) {
    final trimmed = baseUrl.trim();
    if (trimmed.isEmpty) {
      throw const ApiException(
        0,
        'API_BASE_URL is not configured for this release build. Rebuild with --dart-define=API_BASE_URL=https://your-backend-host/api.',
      );
    }
    return Uri.parse('$trimmed$path');
  }

  Map<String, String> _headers({bool jsonBody = true, bool includeAuth = true}) {
    final headers = <String, String>{};
    if (jsonBody) headers['Content-Type'] = 'application/json';
    if (includeAuth && isAuthenticated) headers['Authorization'] = 'Bearer $token';
    return headers;
  }

  Future<Map<String, dynamic>> get(String path) async {
    final res = await http.get(_buildUri(path), headers: _headers());
    return _handleResponse(res);
  }

  Future<Map<String, dynamic>> post(
    String path, {
    Map<String, dynamic>? body,
    bool includeAuth = true,
  }) async {
    final res = await http.post(
      _buildUri(path),
      headers: _headers(includeAuth: includeAuth),
      body: body != null ? jsonEncode(body) : null,
    );
    return _handleResponse(res);
  }

  Future<Map<String, dynamic>> put(
    String path, {
    Map<String, dynamic>? body,
  }) async {
    final res = await http.put(
      _buildUri(path),
      headers: _headers(),
      body: body != null ? jsonEncode(body) : null,
    );
    return _handleResponse(res);
  }

  Future<Map<String, dynamic>> patch(
    String path, {
    Map<String, dynamic>? body,
  }) async {
    final res = await http.patch(
      _buildUri(path),
      headers: _headers(),
      body: body != null ? jsonEncode(body) : null,
    );
    return _handleResponse(res);
  }

  Future<Map<String, dynamic>> delete(String path) async {
    final res = await http.delete(_buildUri(path), headers: _headers());
    return _handleResponse(res);
  }

  Future<Map<String, dynamic>> uploadBytes(
    String path, {
    required List<int> bytes,
    required String fileName,
    Map<String, String> fields = const {},
  }) async {
    final req = http.MultipartRequest('POST', _buildUri(path));
    if (isAuthenticated) req.headers['Authorization'] = 'Bearer $token';
    req.fields.addAll(fields);
    req.files.add(
      http.MultipartFile.fromBytes('file', bytes, filename: fileName),
    );
    final streamed = await req.send();
    final res = await http.Response.fromStream(streamed);
    return _handleResponse(res);
  }

  Map<String, dynamic> _handleResponse(http.Response res) {
    Map<String, dynamic> decoded = {};
    if (res.body.isNotEmpty) {
      try {
        final raw = jsonDecode(res.body);
        if (raw is Map<String, dynamic>) decoded = raw;
      } catch (_) {}
    }
    if (res.statusCode >= 200 && res.statusCode < 300) {
      return decoded;
    }
    throw ApiException(
      res.statusCode,
      decoded['error']?.toString() ?? 'Request failed (${res.statusCode})',
    );
  }

  void clearSession() {
    token = null;
    currentUser = null;
  }
}
