import 'package:flutter/material.dart';
import '../App_Style/App_Screen_Style.dart';

enum OrderSortOption { newest, oldest, status }

/// Search, Status Filter, and Sort controls for Current Order screens.
class OrderFilterBar extends StatelessWidget {
  final TextEditingController searchController;
  final String selectedStatus;
  final OrderSortOption sortOption;
  final ValueChanged<String> onSearchChanged;
  final ValueChanged<String> onStatusChanged;
  final ValueChanged<OrderSortOption> onSortChanged;

  const OrderFilterBar({
    super.key,
    required this.searchController,
    required this.selectedStatus,
    required this.sortOption,
    required this.onSearchChanged,
    required this.onStatusChanged,
    required this.onSortChanged,
  });

  static const List<Map<String, String>> statusOptions = [
    {'key': 'all', 'label': 'All'},
    {'key': 'material_dispatched', 'label': 'Dispatched'},
    {'key': 'material_received', 'label': 'Received'},
    {'key': 'cutting_in_progress', 'label': 'Cutting'},
    {'key': 'ready_for_quality_assembly', 'label': 'Ready'},
  ];

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // Search Input + Sort Menu Row
        Row(
          children: [
            Expanded(
              child: Container(
                height: 44,
                decoration: BoxDecoration(
                  color: AppColors.cardNavy,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: Colors.white12),
                ),
                child: TextField(
                  controller: searchController,
                  onChanged: onSearchChanged,
                  style: const TextStyle(color: Colors.white, fontSize: 14),
                  decoration: InputDecoration(
                    hintText: 'Search Order ID, company, workshop...',
                    hintStyle: const TextStyle(
                      color: AppColors.subtitleGray,
                      fontSize: 13,
                    ),
                    prefixIcon: const Icon(
                      Icons.search_rounded,
                      color: AppColors.accentOrange,
                      size: 20,
                    ),
                    suffixIcon: searchController.text.isNotEmpty
                        ? IconButton(
                            icon: const Icon(
                              Icons.clear_rounded,
                              color: AppColors.subtitleGray,
                              size: 18,
                            ),
                            onPressed: () {
                              searchController.clear();
                              onSearchChanged('');
                            },
                          )
                        : null,
                    border: InputBorder.none,
                    contentPadding: const EdgeInsets.symmetric(vertical: 11),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 10),
            Container(
              height: 44,
              decoration: BoxDecoration(
                color: AppColors.cardNavy,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: Colors.white12),
              ),
              child: PopupMenuButton<OrderSortOption>(
                icon: const Icon(
                  Icons.sort_rounded,
                  color: AppColors.accentOrange,
                ),
                color: AppColors.cardNavy,
                tooltip: 'Sort orders',
                initialValue: sortOption,
                onSelected: onSortChanged,
                itemBuilder: (context) => const [
                  PopupMenuItem(
                    value: OrderSortOption.newest,
                    child: Text(
                      'Sort: Newest First',
                      style: TextStyle(color: Colors.white),
                    ),
                  ),
                  PopupMenuItem(
                    value: OrderSortOption.oldest,
                    child: Text(
                      'Sort: Oldest First',
                      style: TextStyle(color: Colors.white),
                    ),
                  ),
                  PopupMenuItem(
                    value: OrderSortOption.status,
                    child: Text(
                      'Sort: Production Status',
                      style: TextStyle(color: Colors.white),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: 10),
        // Horizontal Status Filter Chips
        SizedBox(
          height: 34,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            itemCount: statusOptions.length,
            separatorBuilder: (_, _) => const SizedBox(width: 8),
            itemBuilder: (context, index) {
              final opt = statusOptions[index];
              final isSelected = selectedStatus == opt['key'];
              return ChoiceChip(
                label: Text(
                  opt['label']!,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.bold,
                    color: isSelected ? Colors.black : Colors.white70,
                  ),
                ),
                selected: isSelected,
                selectedColor: AppColors.accentOrange,
                backgroundColor: AppColors.cardNavy,
                side: BorderSide(
                  color: isSelected ? AppColors.accentOrange : Colors.white12,
                ),
                showCheckmark: false,
                onSelected: (_) => onStatusChanged(opt['key']!),
              );
            },
          ),
        ),
      ],
    );
  }
}
