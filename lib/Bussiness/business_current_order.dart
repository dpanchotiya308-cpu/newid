import 'package:flutter/material.dart';
import '../App_Style/App_Screen_Style.dart';
import '../Resources/business_footer.dart';
import '../Resources/business_header.dart';
import '../Resources/order_filter_bar.dart';
import '../Resources/order_list_item_card.dart';
import '../models/work_order.dart';
import '../services/api_client.dart';
import '../services/order_service.dart';
import 'business_home.dart';
import 'business_menu.dart';
import 'business_notification.dart';
import 'business_order_details.dart';
import 'business_setting.dart';

class BusinessCurrentOrderScreen extends StatefulWidget {
  final Future<List<WorkOrder>> Function()? ordersLoader;

  const BusinessCurrentOrderScreen({super.key, this.ordersLoader});

  @override
  State<BusinessCurrentOrderScreen> createState() =>
      _BusinessCurrentOrderScreenState();
}

class _BusinessCurrentOrderScreenState
    extends State<BusinessCurrentOrderScreen> {
  final int _currentNavIndex = 1; // 1 = Orders Tab Active
  final TextEditingController _searchController = TextEditingController();

  List<WorkOrder> _orders = [];
  bool _isLoading = false;
  String? _errorMessage;
  String _searchQuery = '';
  String _selectedStatus = 'all';
  OrderSortOption _sortOption = OrderSortOption.newest;

  @override
  void initState() {
    super.initState();
    _loadOrders();
  }

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  Future<void> _loadOrders() async {
    final loader = widget.ordersLoader ??
        (ApiClient.instance.isAuthenticated
            ? () => OrderService().fetchOrders()
            : null);

    if (loader == null) {
      setState(() {
        _orders = _defaultFallbackOrders();
        _isLoading = false;
        _errorMessage = null;
      });
      return;
    }

    setState(() {
      _isLoading = true;
      _errorMessage = null;
    });

    try {
      final fetched = await loader();
      if (!mounted) return;
      setState(() {
        _orders = fetched;
        _isLoading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _errorMessage = 'Failed to load orders: $e';
        _isLoading = false;
      });
    }
  }

  List<WorkOrder> _defaultFallbackOrders() {
    final baseDate = DateTime(2026, 2, 18, 11, 45);
    return [
      WorkOrder(
        id: '1',
        orderNumber: '1',
        companyName: 'logo Text Here Technology Pty.Ltd',
        workshopName: 'Excel Machinery Pvt.Ltd',
        materialType: 'Alloy Steel',
        materialGrade: 'En-D-20',
        shape: 'Round',
        length: '45.32mm',
        quantity: 20,
        createdAt: baseDate,
        expectedCompletionDate: DateTime(2026, 2, 25),
        productionStatus: 'material_dispatched',
        displayDate: '11/08/2015',
        displayTime: '11:45 AM',
      ),
      WorkOrder(
        id: '2',
        orderNumber: '2',
        companyName: 'logo Text Here Technology Pty.Ltd',
        workshopName: 'Excel Machinery Pvt.Ltd',
        materialType: 'Alloy Steel',
        materialGrade: 'En-D-20',
        shape: 'Round',
        length: '45.32mm',
        quantity: 20,
        createdAt: baseDate.subtract(const Duration(hours: 2)),
        expectedCompletionDate: DateTime(2026, 2, 26),
        productionStatus: 'material_received',
        displayDate: '11/08/2015',
        displayTime: '11:45 AM',
      ),
      WorkOrder(
        id: '3',
        orderNumber: '3',
        companyName: 'logo Text Here Technology Pty.Ltd',
        workshopName: 'Excel Machinery Pvt.Ltd',
        materialType: 'Alloy Steel',
        materialGrade: 'En-D-20',
        shape: 'Round',
        length: '45.32mm',
        quantity: 20,
        createdAt: baseDate.subtract(const Duration(hours: 4)),
        expectedCompletionDate: DateTime(2026, 2, 27),
        productionStatus: 'cutting_in_progress',
        displayDate: '11/08/2015',
        displayTime: '11:45 AM',
      ),
      WorkOrder(
        id: '4',
        orderNumber: '4',
        companyName: 'logo Text Here Technology Pty.Ltd',
        workshopName: 'Excel Machinery Pvt.Ltd',
        materialType: 'Alloy Steel',
        materialGrade: 'En-D-20',
        shape: 'Round',
        length: '45.32mm',
        quantity: 20,
        createdAt: baseDate.subtract(const Duration(hours: 6)),
        expectedCompletionDate: DateTime(2026, 2, 28),
        productionStatus: 'ready_for_quality_assembly',
        displayDate: '11/08/2015',
        displayTime: '11:45 AM',
      ),
    ];
  }

  List<WorkOrder> get _filteredOrders {
    final query = _searchQuery.trim().toLowerCase();
    final filtered = _orders.where((o) {
      final matchesQuery = query.isEmpty ||
          o.orderNumber.toLowerCase().contains(query) ||
          o.companyName.toLowerCase().contains(query) ||
          o.workshopName.toLowerCase().contains(query);
      final matchesStatus =
          _selectedStatus == 'all' || o.productionStatus == _selectedStatus;
      return matchesQuery && matchesStatus;
    }).toList();

    filtered.sort((a, b) {
      switch (_sortOption) {
        case OrderSortOption.newest:
          return b.createdAt.compareTo(a.createdAt);
        case OrderSortOption.oldest:
          return a.createdAt.compareTo(b.createdAt);
        case OrderSortOption.status:
          return a.statusSortWeight.compareTo(b.statusSortWeight);
      }
    });
    return filtered;
  }

  void _removeOrder(WorkOrder order) {
    final originalIndex = _orders.indexWhere((o) => o.id == order.id);
    if (originalIndex == -1) return;

    setState(() {
      _orders.removeAt(originalIndex);
    });

    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text('Order #${order.orderNumber} removed'),
        duration: const Duration(seconds: 2),
        action: SnackBarAction(
          label: 'Undo',
          textColor: AppColors.accentOrange,
          onPressed: () {
            setState(() {
              _orders.insert(originalIndex, order);
            });
          },
        ),
      ),
    );
  }

  void _openOrderDetails(WorkOrder order) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (context) => BusinessOrderDetailsScreen(
          orderId: order.id,
          orderTitle: 'Order #${order.orderNumber} Details',
          companyName: order.companyName,
          status: order.statusLabel.toUpperCase(),
          orderedDate: order.displayDate,
          materialGrade: '${order.materialType} (${order.materialGrade})',
          tolerances: order.tolerance,
          heatTreatment: order.heatTreatment,
        ),
      ),
    );
  }

  void _onNavTapped(int index) {
    if (index == _currentNavIndex) return;

    if (index == 0) {
      Navigator.pushReplacement(
        context,
        MaterialPageRoute(builder: (context) => const BusinessHomeScreen()),
      );
    } else if (index == 2) {
      Navigator.pushReplacement(
        context,
        MaterialPageRoute(builder: (context) => const SettingScreen()),
      );
    } else if (index == 3) {
      Navigator.pushReplacement(
        context,
        MaterialPageRoute(
          builder: (context) => const BusinessNotificationScreen(),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final visibleOrders = _filteredOrders;

    return Scaffold(
      backgroundColor: AppColors.primaryNavy,
      appBar: BusinessHeader(
        title: 'Current Order',
        showBackButton: true,
        centerTitle: true,
        showMenuButton: true,
        onBackTap: () {
          if (Navigator.canPop(context)) {
            Navigator.pop(context);
          } else {
            Navigator.pushReplacement(
              context,
              MaterialPageRoute(
                builder: (context) => const BusinessHomeScreen(),
              ),
            );
          }
        },
        onMenuTap: () {
          Navigator.push(
            context,
            MaterialPageRoute(
              builder: (context) => const BusinessMenuScreen(),
            ),
          );
        },
      ),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 680),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20.0),
              child: Column(
                children: [
                  const SizedBox(height: 12),
                  OrderFilterBar(
                    searchController: _searchController,
                    selectedStatus: _selectedStatus,
                    sortOption: _sortOption,
                    onSearchChanged: (val) =>
                        setState(() => _searchQuery = val),
                    onStatusChanged: (val) =>
                        setState(() => _selectedStatus = val),
                    onSortChanged: (val) => setState(() => _sortOption = val),
                  ),
                  const SizedBox(height: 12),
                  Expanded(
                    child: _buildBody(visibleOrders),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
      bottomNavigationBar: BusinessFooter(
        selectedIndex: _currentNavIndex,
        onItemTapped: _onNavTapped,
      ),
    );
  }

  Widget _buildBody(List<WorkOrder> visibleOrders) {
    if (_isLoading) {
      return const Center(
        child: CircularProgressIndicator(color: AppColors.accentOrange),
      );
    }

    if (_errorMessage != null) {
      return Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const Icon(
              Icons.error_outline_rounded,
              size: 56,
              color: Colors.redAccent,
            ),
            const SizedBox(height: 12),
            Text(
              _errorMessage!,
              textAlign: TextAlign.center,
              style: AppTextStyles.subtitle,
            ),
            const SizedBox(height: 16),
            ElevatedButton(
              onPressed: _loadOrders,
              style: AppStyles.primaryButtonStyle,
              child: const Text('Retry'),
            ),
          ],
        ),
      );
    }

    if (visibleOrders.isEmpty) {
      return Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const Icon(
              Icons.inbox_rounded,
              size: 64,
              color: AppColors.subtitleGray,
            ),
            const SizedBox(height: 16),
            const Text(
              'No Current Orders',
              style: AppTextStyles.emptyOrderText,
            ),
            const SizedBox(height: 16),
            ElevatedButton(
              onPressed: () {
                setState(() {
                  _searchController.clear();
                  _searchQuery = '';
                  _selectedStatus = 'all';
                });
                _loadOrders();
              },
              style: AppStyles.primaryButtonStyle,
              child: const Text('Reload Orders'),
            ),
          ],
        ),
      );
    }

    return RefreshIndicator(
      color: AppColors.accentOrange,
      onRefresh: _loadOrders,
      child: ListView.builder(
        physics: const AlwaysScrollableScrollPhysics(
          parent: BouncingScrollPhysics(),
        ),
        padding: const EdgeInsets.only(top: 4, bottom: 20),
        itemCount: visibleOrders.length,
        itemBuilder: (context, index) {
          final order = visibleOrders[index];
          return Padding(
            padding: const EdgeInsets.only(bottom: 16),
            child: OrderListItemCard(
              order: order,
              isSupplierView: false,
              onTap: () => _openOrderDetails(order),
              onRemove: () => _removeOrder(order),
            ),
          );
        },
      ),
    );
  }
}
