import 'package:flutter/material.dart';
import '../App_Style/App_Screen_Style.dart';
import '../models/work_order.dart';

/// Reusable Figma-styled Order Card for Current Order ListView.builder.
class OrderListItemCard extends StatelessWidget {
  final WorkOrder order;
  final VoidCallback? onTap;
  final VoidCallback? onRemove;
  final bool isSupplierView;

  const OrderListItemCard({
    super.key,
    required this.order,
    this.onTap,
    this.onRemove,
    this.isSupplierView = true,
  });

  Color _statusBadgeColor() {
    if (order.acceptanceStatus == 'rejected') return Colors.redAccent;
    switch (order.productionStatus) {
      case 'material_dispatched':
        return AppColors.accentOrange;
      case 'material_received':
        return AppColors.statusBlue;
      case 'cutting_in_progress':
        return const Color(0xFF7E57C2);
      case 'ready_for_quality_assembly':
        return AppColors.statusGreen;
      default:
        return AppColors.subtitleGray;
    }
  }

  Color _statusTextColor() {
    if (order.productionStatus == 'material_dispatched' ||
        order.productionStatus == 'ready_for_quality_assembly') {
      return Colors.black;
    }
    return Colors.white;
  }

  String _formatDate(DateTime? dt) {
    if (dt == null) return 'TBD';
    return '${dt.day.toString().padLeft(2, '0')}/${dt.month.toString().padLeft(2, '0')}/${dt.year}';
  }

  @override
  Widget build(BuildContext context) {
    final statusColor = _statusBadgeColor();
    final statusFg = _statusTextColor();

    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(14),
        child: Container(
          decoration: AppStyles.currentOrderCardDecoration,
          padding: const EdgeInsets.symmetric(horizontal: 18.0, vertical: 16.0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Top Row: Order ID badge, Status pill, and Remove icon
              Row(
                children: [
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 3,
                    ),
                    decoration: BoxDecoration(
                      color: AppColors.primaryNavy,
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: Text(
                      '#${order.orderNumber}',
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 12,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 3,
                        ),
                        decoration: BoxDecoration(
                          color: statusColor,
                          borderRadius: BorderRadius.circular(20),
                        ),
                        child: Text(
                          order.statusLabel,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            color: statusFg,
                            fontSize: 11.5,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ),
                    ),
                  ),
                  if (onRemove != null)
                    GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTap: onRemove,
                      child: const Padding(
                        padding: EdgeInsets.only(left: 8.0, bottom: 4.0),
                        child: Icon(
                          Icons.close_rounded,
                          size: 20,
                          color: Colors.black,
                        ),
                      ),
                    ),
                ],
              ),

              const SizedBox(height: 10),

              // Company Name (Underlined per Figma)
              Text(
                order.companyName,
                style: AppTextStyles.currentOrderCompany,
              ),

              const SizedBox(height: 8),

              // Specs Line 1: Material & Shape
              Text(
                isSupplierView
                    ? 'Material  : - ${order.materialGrade} , ${order.shape}'
                    : 'Material : - ${order.materialGrade} , ${order.shape}',
                style: AppTextStyles.currentOrderSpecs,
              ),

              const SizedBox(height: 4),

              // Specs Line 2: Length & Quantity (Pish)
              Text(
                'Length :-${order.length} , Pish:-${order.quantity}',
                style: AppTextStyles.currentOrderSpecs,
              ),

              const SizedBox(height: 6),

              // Workshop, Material Type & Expected Completion
              Text(
                'Workshop: ${order.workshopName}  •  ${order.materialType}${order.expectedCompletionDate != null ? '  •  Due: ${_formatDate(order.expectedCompletionDate)}' : ''}',
                style: const TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w600,
                  color: Color(0xFF334155),
                ),
              ),

              const SizedBox(height: 10),

              // Bottom Row: Date (Left) & Time (Right)
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    order.displayDate.isNotEmpty
                        ? order.displayDate
                        : _formatDate(order.createdAt),
                    style: AppTextStyles.currentOrderDateTime,
                  ),
                  Text(
                    order.displayTime.isNotEmpty
                        ? order.displayTime
                        : '${order.createdAt.hour.toString().padLeft(2, '0')}:${order.createdAt.minute.toString().padLeft(2, '0')}',
                    style: AppTextStyles.currentOrderDateTime,
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
