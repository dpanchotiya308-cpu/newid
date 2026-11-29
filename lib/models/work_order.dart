/// WorkOrder model representing a SubSetu subcontracting job order.
/// Designed to map cleanly to both the local REST API and future Supabase tables.
class WorkOrder {
  final String id;
  final String orderNumber;
  final String supplierId;
  final String workshopId;
  final String companyName;
  final String workshopName;
  final String materialType;
  final String materialGrade;
  final String shape;
  final String length;
  final String width;
  final String diameter;
  final int quantity;
  final String tolerance;
  final String heatTreatment;
  final String machiningSpecs;
  final String? blueprintUrl;
  final double agreedRate;
  final DateTime createdAt;
  final DateTime? expectedCompletionDate;
  final String acceptanceStatus; // pending | accepted | rejected
  final String productionStatus; // material_dispatched | material_received | cutting_in_progress | ready_for_quality_assembly
  final String displayDate;
  final String displayTime;

  const WorkOrder({
    required this.id,
    required this.orderNumber,
    this.supplierId = '',
    this.workshopId = '',
    required this.companyName,
    this.workshopName = 'Unassigned',
    required this.materialType,
    this.materialGrade = 'EN-D-20',
    this.shape = 'Round',
    required this.length,
    this.width = '20mm',
    this.diameter = '',
    required this.quantity,
    this.tolerance = '±0.05 mm',
    this.heatTreatment = 'Required',
    this.machiningSpecs = '',
    this.blueprintUrl,
    this.agreedRate = 0.0,
    required this.createdAt,
    this.expectedCompletionDate,
    this.acceptanceStatus = 'pending',
    this.productionStatus = 'material_dispatched',
    this.displayDate = '',
    this.displayTime = '',
  });

  String get statusLabel {
    if (acceptanceStatus == 'rejected') return 'Rejected';
    switch (productionStatus) {
      case 'material_dispatched':
        return 'Material Dispatched';
      case 'material_received':
        return 'Material Received';
      case 'cutting_in_progress':
        return 'Cutting in Progress';
      case 'ready_for_quality_assembly':
        return 'Ready for Quality Assembly';
      default:
        return acceptanceStatus == 'accepted' ? 'Accepted' : 'Pending';
    }
  }

  int get statusSortWeight {
    switch (productionStatus) {
      case 'material_dispatched':
        return 1;
      case 'material_received':
        return 2;
      case 'cutting_in_progress':
        return 3;
      case 'ready_for_quality_assembly':
        return 4;
      default:
        return 0;
    }
  }

  factory WorkOrder.fromJson(Map<String, dynamic> json) {
    final created = DateTime.tryParse(json['created_at']?.toString() ?? '') ??
        DateTime.now();
    final expected =
        DateTime.tryParse(json['expected_completion_date']?.toString() ?? '');
    return WorkOrder(
      id: json['id']?.toString() ?? '',
      orderNumber: json['order_number']?.toString() ??
          json['id']?.toString() ??
          'WO-000',
      supplierId: json['supplier_id']?.toString() ?? '',
      workshopId: json['workshop_id']?.toString() ?? '',
      companyName: json['company_name']?.toString() ??
          json['client_company']?.toString() ??
          'Unknown Company',
      workshopName:
          json['workshop_name']?.toString() ?? 'Excel Machinery Pvt.Ltd',
      materialType: json['material_type']?.toString() ?? 'Steel',
      materialGrade: json['material_grade']?.toString() ?? 'EN-8',
      shape: json['shape']?.toString() ?? 'Round',
      length: json['length_mm'] != null
          ? '${json['length_mm']}mm'
          : (json['length']?.toString() ?? '0mm'),
      width: json['width_mm'] != null
          ? '${json['width_mm']}mm'
          : (json['width']?.toString() ?? '0mm'),
      diameter: json['diameter_mm'] != null
          ? '${json['diameter_mm']}mm'
          : (json['diameter']?.toString() ?? ''),
      quantity: int.tryParse(json['quantity']?.toString() ?? '0') ?? 0,
      tolerance: json['tolerance']?.toString() ?? '±0.05 mm',
      heatTreatment: json['heat_treatment']?.toString() ?? 'Required',
      machiningSpecs: json['machining_specs']?.toString() ?? '',
      blueprintUrl: json['blueprint_path']?.toString(),
      agreedRate:
          double.tryParse(json['agreed_rate']?.toString() ?? '0') ?? 0.0,
      createdAt: created,
      expectedCompletionDate: expected,
      acceptanceStatus: json['acceptance_status']?.toString() ?? 'pending',
      productionStatus:
          json['production_status']?.toString() ?? 'material_dispatched',
      displayDate: json['display_date']?.toString() ??
          '${created.day.toString().padLeft(2, '0')}/${created.month.toString().padLeft(2, '0')}/${created.year}',
      displayTime: json['display_time']?.toString() ??
          '${created.hour.toString().padLeft(2, '0')}:${created.minute.toString().padLeft(2, '0')}',
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'order_number': orderNumber,
        'supplier_id': supplierId,
        'workshop_id': workshopId,
        'client_company': companyName,
        'workshop_name': workshopName,
        'material_type': materialType,
        'material_grade': materialGrade,
        'shape': shape,
        'length': length,
        'width': width,
        'diameter': diameter,
        'quantity': quantity,
        'tolerance': tolerance,
        'heat_treatment': heatTreatment,
        'machining_specs': machiningSpecs,
        'blueprint_path': blueprintUrl,
        'agreed_rate': agreedRate,
        'created_at': createdAt.toIso8601String(),
        'expected_completion_date': expectedCompletionDate?.toIso8601String(),
        'acceptance_status': acceptanceStatus,
        'production_status': productionStatus,
      };
}
