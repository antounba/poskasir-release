-- phpMyAdmin SQL Dump
-- version 5.2.0
-- https://www.phpmyadmin.net/
--
-- Host: localhost:3306
-- Generation Time: Nov 21, 2026 at 10:25 AM
-- Server version: 8.0.30
-- PHP Version: 8.3.16

SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
START TRANSACTION;
SET time_zone = "+00:00";


/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;

--
-- Database: `pos_kasir`
--

-- --------------------------------------------------------

--
-- Table structure for table `app_license`
--

CREATE TABLE `app_license` (
  `id` int NOT NULL,
  `license_key` text COLLATE utf8mb4_general_ci,
  `serial_key` varchar(120) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `machine_id` varchar(64) COLLATE utf8mb4_general_ci NOT NULL,
  `store_name` varchar(150) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `plan` varchar(50) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'trial',
  `mode` varchar(30) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'hybrid',
  `status` varchar(30) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'trial',
  `trial_started_at` datetime DEFAULT NULL,
  `expires_at` date DEFAULT NULL,
  `last_online_check` datetime DEFAULT NULL,
  `payload_json` text COLLATE utf8mb4_general_ci,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `barcode_templates`
--

CREATE TABLE `barcode_templates` (
  `id` int NOT NULL,
  `name` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `label_type` enum('produk','rak') CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'produk',
  `width_mm` decimal(6,2) NOT NULL DEFAULT '110.00',
  `height_mm` decimal(6,2) NOT NULL DEFAULT '15.00',
  `columns_count` int NOT NULL DEFAULT '3',
  `gap_mm` decimal(5,2) NOT NULL DEFAULT '2.00',
  `padding_mm` decimal(5,2) NOT NULL DEFAULT '1.00',
  `show_qr` tinyint(1) NOT NULL DEFAULT '1',
  `qr_position` varchar(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'left',
  `qr_size_mm` decimal(5,2) NOT NULL DEFAULT '8.00',
  `qr_offset_x_mm` decimal(5,2) NOT NULL DEFAULT '0.00',
  `qr_offset_y_mm` decimal(5,2) NOT NULL DEFAULT '0.00',
  `show_barcode` tinyint(1) NOT NULL DEFAULT '1',
  `barcode_position` varchar(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'center',
  `barcode_width_mm` decimal(6,2) NOT NULL DEFAULT '20.00',
  `barcode_height_mm` decimal(5,2) NOT NULL DEFAULT '7.00',
  `show_barcode_value` tinyint(1) NOT NULL DEFAULT '1',
  `barcode_font_size_pt` decimal(4,1) NOT NULL DEFAULT '5.0',
  `barcode_offset_x_mm` decimal(5,2) NOT NULL DEFAULT '0.00',
  `barcode_offset_y_mm` decimal(5,2) NOT NULL DEFAULT '0.00',
  `show_product_name` tinyint(1) NOT NULL DEFAULT '1',
  `name_position` varchar(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'top-full',
  `name_font_size_pt` decimal(4,1) NOT NULL DEFAULT '6.0',
  `name_width_mm` decimal(6,2) NOT NULL DEFAULT '0.00',
  `name_wrap` tinyint(1) NOT NULL DEFAULT '1',
  `name_max_lines` int NOT NULL DEFAULT '0',
  `show_name_unit` tinyint(1) NOT NULL DEFAULT '0',
  `name_offset_x_mm` decimal(5,2) NOT NULL DEFAULT '0.00',
  `name_offset_y_mm` decimal(5,2) NOT NULL DEFAULT '0.00',
  `show_price` tinyint(1) NOT NULL DEFAULT '1',
  `price_position` varchar(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'bottom-full',
  `price_font_size_pt` decimal(4,1) NOT NULL DEFAULT '7.0',
  `price_width_mm` decimal(6,2) NOT NULL DEFAULT '0.00',
  `show_price_unit` tinyint(1) NOT NULL DEFAULT '1',
  `show_price_currency` tinyint(1) NOT NULL DEFAULT '1',
  `price_offset_x_mm` decimal(5,2) NOT NULL DEFAULT '0.00',
  `price_offset_y_mm` decimal(5,2) NOT NULL DEFAULT '0.00',
  `show_store_name` tinyint(1) NOT NULL DEFAULT '0',
  `store_name_text` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT '',
  `store_name_direction` varchar(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'bottom-to-top',
  `store_name_font_size_pt` decimal(4,1) NOT NULL DEFAULT '5.5',
  `store_name_offset_x_mm` decimal(5,2) NOT NULL DEFAULT '0.00',
  `store_name_offset_y_mm` decimal(5,2) NOT NULL DEFAULT '0.00',
  `font_family` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'Arial, Helvetica, sans-serif',
  `store_name_font_family` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'Arial, Helvetica, sans-serif',
  `name_font_family` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'Arial, Helvetica, sans-serif',
  `price_font_family` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'Arial, Helvetica, sans-serif',
  `barcode_font_family` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT '"Courier New", Courier, monospace',
  `printer_name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `is_default` tinyint(1) NOT NULL DEFAULT '0',
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `brands`
--

CREATE TABLE `brands` (
  `id` int NOT NULL,
  `nama_merek` varchar(50) COLLATE utf8mb4_general_ci NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `cashbon_payments`
--

CREATE TABLE `cashbon_payments` (
  `id` int NOT NULL,
  `sale_id` int NOT NULL,
  `customer_id` int NOT NULL,
  `jumlah_bayar` decimal(12,2) NOT NULL,
  `tanggal_bayar` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `keterangan` text COLLATE utf8mb4_general_ci
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `categories`
--

CREATE TABLE `categories` (
  `id` int NOT NULL,
  `nama_kategori` varchar(50) COLLATE utf8mb4_general_ci NOT NULL,
  `keterangan` varchar(150) COLLATE utf8mb4_general_ci DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `customers`
--

CREATE TABLE `customers` (
  `id` int NOT NULL,
  `kode_pelanggan` varchar(20) COLLATE utf8mb4_general_ci NOT NULL,
  `nama` varchar(100) COLLATE utf8mb4_general_ci NOT NULL,
  `telepon` varchar(20) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `level_harga` enum('level_1','level_2','level_3') COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'level_1',
  `alamat` text COLLATE utf8mb4_general_ci,
  `limit_cashbon` decimal(12,2) DEFAULT '0.00',
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `deposit`
--

CREATE TABLE `deposit` (
  `id` int NOT NULL,
  `no_referensi` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `customer_id` int NOT NULL,
  `kode_pelanggan` varchar(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `nama_pelanggan` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `tipe` enum('TOPUP','POTONG_CASHBON','PENARIKAN') CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'TOPUP',
  `nominal` decimal(14,2) NOT NULL DEFAULT '0.00',
  `metode` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT 'Tunai',
  `tanggal` datetime DEFAULT CURRENT_TIMESTAMP,
  `keterangan` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `no_faktur_terkait` varchar(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `item_prices`
--

CREATE TABLE `item_prices` (
  `id` int NOT NULL,
  `product_id` int NOT NULL,
  `tipe_harga` enum('Satu Harga','Berdasarkan Jumlah','Level Harga','Berdasarkan Satuan') COLLATE utf8mb4_general_ci DEFAULT 'Satu Harga',
  `unit_name` varchar(20) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `harga_jual` decimal(12,2) NOT NULL,
  `margin_persen` decimal(5,2) DEFAULT '0.00',
  `min_qty` int DEFAULT '1'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `item_products`
--

CREATE TABLE `item_products` (
  `id` int NOT NULL,
  `tipe_item` enum('Barang','Jasa') COLLATE utf8mb4_general_ci DEFAULT 'Barang',
  `kode_item` varchar(50) COLLATE utf8mb4_general_ci NOT NULL,
  `nama_item` varchar(150) COLLATE utf8mb4_general_ci NOT NULL,
  `jenis` varchar(50) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `merek` varchar(50) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `rak` varchar(50) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `hpp_system` enum('FIFO','LIFO','AVG') COLLATE utf8mb4_general_ci DEFAULT 'FIFO',
  `pajak_include` int DEFAULT '0',
  `keterangan` text COLLATE utf8mb4_general_ci,
  `gambar` varchar(255) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `status_jual` enum('Masih dijual','Tidak Dijual') COLLATE utf8mb4_general_ci DEFAULT 'Masih dijual',
  `stok_minimal` int NOT NULL DEFAULT '5',
  `is_serial` tinyint(1) DEFAULT '0',
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `item_units`
--

CREATE TABLE `item_units` (
  `id` int NOT NULL,
  `product_id` int NOT NULL,
  `nama_satuan` varchar(20) COLLATE utf8mb4_general_ci NOT NULL,
  `konversi` int DEFAULT '1',
  `barcode` varchar(50) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `harga_pokok` decimal(12,2) DEFAULT '0.00',
  `is_default_unit` tinyint(1) DEFAULT '0'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `nota_template`
--

CREATE TABLE `nota_template` (
  `id` int NOT NULL,
  `template_type` varchar(20) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'thermal',
  `paper_width` varchar(20) COLLATE utf8mb4_general_ci NOT NULL DEFAULT '58',
  `paper_size` varchar(20) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'A4',
  `settings_json` longtext COLLATE utf8mb4_general_ci NOT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `products`
--

CREATE TABLE `products` (
  `id` int NOT NULL,
  `barcode` varchar(50) COLLATE utf8mb4_general_ci NOT NULL,
  `nama_barang` varchar(150) COLLATE utf8mb4_general_ci NOT NULL,
  `jenis` enum('barang','jasa') COLLATE utf8mb4_general_ci DEFAULT 'barang',
  `unit_id` int DEFAULT NULL,
  `harga_beli` decimal(12,2) DEFAULT '0.00',
  `harga_jual` decimal(12,2) NOT NULL,
  `stok` int DEFAULT '0',
  `stok_minimal` int DEFAULT '5',
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `purchases`
--

CREATE TABLE `purchases` (
  `id` int NOT NULL,
  `invoice_no` varchar(50) COLLATE utf8mb4_general_ci NOT NULL,
  `supplier_id` int DEFAULT NULL,
  `total_amount` decimal(15,2) NOT NULL DEFAULT '0.00',
  `notes` text COLLATE utf8mb4_general_ci,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `purchase_details`
--

CREATE TABLE `purchase_details` (
  `id` int NOT NULL,
  `purchase_id` int NOT NULL,
  `product_id` int NOT NULL,
  `unit` varchar(50) COLLATE utf8mb4_general_ci DEFAULT 'Pcs',
  `qty` int NOT NULL DEFAULT '1',
  `cost_price` decimal(15,2) NOT NULL DEFAULT '0.00',
  `subtotal` decimal(15,2) NOT NULL DEFAULT '0.00'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `sales`
--

CREATE TABLE `sales` (
  `id` int NOT NULL,
  `no_faktur` varchar(50) COLLATE utf8mb4_general_ci NOT NULL,
  `user_id` int NOT NULL,
  `customer_id` int DEFAULT NULL,
  `subtotal` decimal(12,2) DEFAULT '0.00',
  `diskon` decimal(12,2) DEFAULT '0.00',
  `total_bayar` decimal(12,2) DEFAULT '0.00',
  `jumlah_uang` decimal(12,2) DEFAULT '0.00',
  `kembalian` decimal(12,2) DEFAULT '0.00',
  `metode_pembayaran` varchar(50) COLLATE utf8mb4_general_ci DEFAULT 'Tunai',
  `print_mode` varchar(50) COLLATE utf8mb4_general_ci DEFAULT 'thermal',
  `status_pembayaran` varchar(50) COLLATE utf8mb4_general_ci DEFAULT 'Lunas',
  `keterangan_antrian` varchar(255) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `keterangan` varchar(255) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `sale_details`
--

CREATE TABLE `sale_details` (
  `id` int NOT NULL,
  `sale_id` int NOT NULL,
  `product_id` int NOT NULL,
  `harga_satuan` decimal(12,2) DEFAULT '0.00',
  `qty` int NOT NULL,
  `subtotal` decimal(12,2) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `settings`
--

CREATE TABLE `settings` (
  `id` int NOT NULL,
  `nama_toko` varchar(150) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'POS Cashbon System',
  `alamat_toko` text COLLATE utf8mb4_general_ci,
  `telepon_toko` varchar(50) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `header_struk` varchar(255) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `footer_struk` varchar(255) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `paper_size` varchar(20) COLLATE utf8mb4_general_ci DEFAULT '58mm',
  `auto_print_struk` tinyint(1) DEFAULT '1',
  `logo_toko` longtext COLLATE utf8mb4_general_ci,
  `stempel_toko` longtext COLLATE utf8mb4_general_ci,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `auto_backup` tinyint(1) NOT NULL DEFAULT '0',
  `min_profit_percent` decimal(5,2) DEFAULT '2.00',
  `google_drive_refresh_token` text COLLATE utf8mb4_general_ci,
  `google_drive_email` varchar(255) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `google_drive_auto_backup` tinyint(1) NOT NULL DEFAULT '0',
  `google_drive_folder_id` varchar(255) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `google_drive_last_backup_at` datetime DEFAULT NULL,
  `fonnte_token` varchar(255) COLLATE utf8mb4_general_ci DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `stock_cards`
--

CREATE TABLE `stock_cards` (
  `id` int NOT NULL,
  `product_id` int NOT NULL,
  `no_ref` varchar(100) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `tipe` varchar(50) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `unit_name` varchar(50) COLLATE utf8mb4_general_ci DEFAULT 'Pcs',
  `tipe_transaksi` enum('PEMBELIAN','PENJUALAN','ADJUSTMENT_MASUK','ADJUSTMENT_KELUAR') COLLATE utf8mb4_general_ci NOT NULL,
  `referensi_no` varchar(100) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `qty_masuk` int DEFAULT '0',
  `qty_keluar` int DEFAULT '0',
  `saldo_stok` int DEFAULT '0',
  `keterangan` text COLLATE utf8mb4_general_ci,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `stock_opnames`
--

CREATE TABLE `stock_opnames` (
  `id` int NOT NULL,
  `product_id` int NOT NULL,
  `stok_sistem` int NOT NULL,
  `stok_fisik` int NOT NULL,
  `selisih` int NOT NULL,
  `keterangan` text COLLATE utf8mb4_general_ci,
  `user_id` int NOT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `suppliers`
--

CREATE TABLE `suppliers` (
  `id` int NOT NULL,
  `nama` varchar(100) COLLATE utf8mb4_general_ci NOT NULL,
  `telepon` varchar(20) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `alamat` text COLLATE utf8mb4_general_ci,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `units`
--

CREATE TABLE `units` (
  `id` int NOT NULL,
  `nama_satuan` varchar(20) COLLATE utf8mb4_general_ci NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `users`
--

CREATE TABLE `users` (
  `id` int NOT NULL,
  `name` varchar(100) COLLATE utf8mb4_general_ci NOT NULL,
  `username` varchar(50) COLLATE utf8mb4_general_ci NOT NULL,
  `password` varchar(255) COLLATE utf8mb4_general_ci NOT NULL,
  `pin_code` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `role` enum('admin','kasir') COLLATE utf8mb4_general_ci DEFAULT 'kasir',
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Indexes for dumped tables
--

--
-- Indexes for table `app_license`
--
ALTER TABLE `app_license`
  ADD PRIMARY KEY (`id`);

--
-- Indexes for table `barcode_templates`
--
ALTER TABLE `barcode_templates`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `uniq_barcode_template_name` (`name`);

--
-- Indexes for table `brands`
--
ALTER TABLE `brands`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `nama_merek` (`nama_merek`);

--
-- Indexes for table `cashbon_payments`
--
ALTER TABLE `cashbon_payments`
  ADD PRIMARY KEY (`id`),
  ADD KEY `sale_id` (`sale_id`),
  ADD KEY `customer_id` (`customer_id`);

--
-- Indexes for table `categories`
--
ALTER TABLE `categories`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `nama_kategori` (`nama_kategori`);

--
-- Indexes for table `customers`
--
ALTER TABLE `customers`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `kode_pelanggan` (`kode_pelanggan`);

--
-- Indexes for table `deposit`
--
ALTER TABLE `deposit`
  ADD PRIMARY KEY (`id`),
  ADD KEY `idx_deposit_customer` (`customer_id`),
  ADD KEY `idx_deposit_ref` (`no_referensi`);

--
-- Indexes for table `item_prices`
--
ALTER TABLE `item_prices`
  ADD PRIMARY KEY (`id`),
  ADD KEY `product_id` (`product_id`);

--
-- Indexes for table `item_products`
--
ALTER TABLE `item_products`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `kode_item` (`kode_item`);

--
-- Indexes for table `item_units`
--
ALTER TABLE `item_units`
  ADD PRIMARY KEY (`id`),
  ADD KEY `product_id` (`product_id`);

--
-- Indexes for table `nota_template`
--
ALTER TABLE `nota_template`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `uniq_template_type` (`template_type`);

--
-- Indexes for table `products`
--
ALTER TABLE `products`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `barcode` (`barcode`),
  ADD KEY `unit_id` (`unit_id`);

--
-- Indexes for table `purchases`
--
ALTER TABLE `purchases`
  ADD PRIMARY KEY (`id`);

--
-- Indexes for table `purchase_details`
--
ALTER TABLE `purchase_details`
  ADD PRIMARY KEY (`id`),
  ADD KEY `purchase_id` (`purchase_id`);

--
-- Indexes for table `sales`
--
ALTER TABLE `sales`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `no_faktur` (`no_faktur`),
  ADD KEY `user_id` (`user_id`),
  ADD KEY `customer_id` (`customer_id`);

--
-- Indexes for table `sale_details`
--
ALTER TABLE `sale_details`
  ADD PRIMARY KEY (`id`),
  ADD KEY `sale_id` (`sale_id`),
  ADD KEY `product_id` (`product_id`);

--
-- Indexes for table `settings`
--
ALTER TABLE `settings`
  ADD PRIMARY KEY (`id`);

--
-- Indexes for table `stock_cards`
--
ALTER TABLE `stock_cards`
  ADD PRIMARY KEY (`id`),
  ADD KEY `product_id` (`product_id`);

--
-- Indexes for table `stock_opnames`
--
ALTER TABLE `stock_opnames`
  ADD PRIMARY KEY (`id`),
  ADD KEY `product_id` (`product_id`),
  ADD KEY `user_id` (`user_id`);

--
-- Indexes for table `suppliers`
--
ALTER TABLE `suppliers`
  ADD PRIMARY KEY (`id`);

--
-- Indexes for table `units`
--
ALTER TABLE `units`
  ADD PRIMARY KEY (`id`);

--
-- Indexes for table `users`
--
ALTER TABLE `users`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `username` (`username`);

--
-- AUTO_INCREMENT for dumped tables
--

--
-- AUTO_INCREMENT for table `app_license`
--
ALTER TABLE `app_license`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `barcode_templates`
--
ALTER TABLE `barcode_templates`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `brands`
--
ALTER TABLE `brands`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `cashbon_payments`
--
ALTER TABLE `cashbon_payments`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `categories`
--
ALTER TABLE `categories`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `customers`
--
ALTER TABLE `customers`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `deposit`
--
ALTER TABLE `deposit`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `item_prices`
--
ALTER TABLE `item_prices`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `item_products`
--
ALTER TABLE `item_products`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `item_units`
--
ALTER TABLE `item_units`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `nota_template`
--
ALTER TABLE `nota_template`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `products`
--
ALTER TABLE `products`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `purchases`
--
ALTER TABLE `purchases`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `purchase_details`
--
ALTER TABLE `purchase_details`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `sales`
--
ALTER TABLE `sales`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `sale_details`
--
ALTER TABLE `sale_details`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `settings`
--
ALTER TABLE `settings`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `stock_cards`
--
ALTER TABLE `stock_cards`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `stock_opnames`
--
ALTER TABLE `stock_opnames`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `suppliers`
--
ALTER TABLE `suppliers`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `units`
--
ALTER TABLE `units`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `users`
--
ALTER TABLE `users`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- Constraints for dumped tables
--

--
-- Constraints for table `cashbon_payments`
--
ALTER TABLE `cashbon_payments`
  ADD CONSTRAINT `cashbon_payments_ibfk_1` FOREIGN KEY (`sale_id`) REFERENCES `sales` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `cashbon_payments_ibfk_2` FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`);

--
-- Constraints for table `item_prices`
--
ALTER TABLE `item_prices`
  ADD CONSTRAINT `item_prices_ibfk_1` FOREIGN KEY (`product_id`) REFERENCES `item_products` (`id`) ON DELETE CASCADE;

--
-- Constraints for table `item_units`
--
ALTER TABLE `item_units`
  ADD CONSTRAINT `item_units_ibfk_1` FOREIGN KEY (`product_id`) REFERENCES `item_products` (`id`) ON DELETE CASCADE;

--
-- Constraints for table `products`
--
ALTER TABLE `products`
  ADD CONSTRAINT `products_ibfk_1` FOREIGN KEY (`unit_id`) REFERENCES `units` (`id`) ON DELETE SET NULL;

--
-- Constraints for table `purchase_details`
--
ALTER TABLE `purchase_details`
  ADD CONSTRAINT `purchase_details_ibfk_1` FOREIGN KEY (`purchase_id`) REFERENCES `purchases` (`id`) ON DELETE CASCADE;

--
-- Constraints for table `sales`
--
ALTER TABLE `sales`
  ADD CONSTRAINT `sales_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`),
  ADD CONSTRAINT `sales_ibfk_2` FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`) ON DELETE SET NULL;

--
-- Constraints for table `sale_details`
--
ALTER TABLE `sale_details`
  ADD CONSTRAINT `sale_details_ibfk_1` FOREIGN KEY (`sale_id`) REFERENCES `sales` (`id`) ON DELETE CASCADE;

--
-- Constraints for table `stock_cards`
--
ALTER TABLE `stock_cards`
  ADD CONSTRAINT `stock_cards_ibfk_1` FOREIGN KEY (`product_id`) REFERENCES `item_products` (`id`) ON DELETE CASCADE;

--
-- Constraints for table `stock_opnames`
--
ALTER TABLE `stock_opnames`
  ADD CONSTRAINT `stock_opnames_ibfk_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  ADD CONSTRAINT `stock_opnames_ibfk_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`);
COMMIT;

/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
