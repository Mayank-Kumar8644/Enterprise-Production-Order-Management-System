'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  LayoutDashboard, ShoppingBag, Scissors, Box, Users, LogOut, Search,
  AlertCircle, CheckCircle, Clock, Truck, ChevronRight, FileText, Factory, Package
} from 'lucide-react';
import { apiGet, apiPatch, apiPost } from '@/lib/client/api';

type DashboardStats = {
  totalOrders: number; codPending: number; prepaidPending: number;
  inManufacturing: number; readyToShip: number; shipped: number;
  delivered: number; cancelled: number; delayedOrders: number; lowFabricAlerts: number;
};

type Worker = { id: number; name: string; role: string; activeItems: number; completedToday: number; };
type FabricRow = { id: string; fabricName: string; stockMeters: number; lowStockThreshold: number; };
type InventoryRow = { id: string; sku: string; size: string; quantity: number; source: string; };

type ItemRow = {
  id: string; orderId: string; productName: string; sku: string; size: string;
  barcode: string; currentStage: string; assignedWorkerId?: number;
  assignedWorkerName?: string; itemNotes?: string; priority?: string;
};

type OrderRow = {
  id: string; orderNumber: string; customer: string; phone?: string;
  customerEmail?: string; address?: string; pincode?: string; paymentType: string;
  orderValue: number; status: string; orderNotes?: string; dueDate: string;
  sizeVerified?: boolean; items: ItemRow[];
};

type DashboardPayload = {
  stats: DashboardStats; codPendingOrders: OrderRow[]; prepaidPendingOrders: OrderRow[];
  allOrders: OrderRow[]; workers: Worker[]; fabricInventory: FabricRow[]; readyInventory: InventoryRow[];
};

type SessionUser = { id: number; name: string; role: string; phone?: string; email?: string; interface: 'admin' | 'manager'; };

const STAGES = [
  'readyForCutting', 'inCutting', 'readyForStitching', 'inStitching',
  'readyForHandwork', 'inHandwork', 'readyForQc', 'rework',
  'readyForPackaging', 'inPackaging', 'readyForShipping', 'shipped', 'delivered'
];

type Tab = 'overview' | 'orders' | 'manufacturing' | 'inventory' | 'workers';

export default function DashboardClient() {
  const router = useRouter();
  const [payload, setPayload] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<Tab>('overview');
  const [user, setUser] = useState<SessionUser | null>(null);
  const [search, setSearch] = useState('');

  const loadDashboard = useCallback(async () => {
    try {
      const { user } = await apiGet<{ user: SessionUser }>('/api/auth/me');
      setUser(user);
      const data = await apiGet<DashboardPayload>('/api/dashboard');
      setPayload(data);
    } catch {
      router.replace('/login');
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => { void loadDashboard(); }, [loadDashboard]);

  const logout = async () => {
    await apiPost('/api/auth/logout', {});
    router.replace('/login');
  };

  if (loading) return <div className="flex h-screen items-center justify-center bg-slate-50"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600" /></div>;
  if (!payload || !user) return null;

  const NavItem = ({ id, icon: Icon, label }: { id: Tab, icon: any, label: string }) => (
    <button
      onClick={() => setActiveTab(id)}
      className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${
        activeTab === id ? 'bg-indigo-50 text-indigo-700 font-semibold' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
      }`}
    >
      <Icon className="w-5 h-5" />
      <span>{label}</span>
    </button>
  );

  return (
    <div className="flex h-screen bg-slate-50 text-slate-900 font-sans">
      {/* Sidebar */}
      <aside className="w-64 bg-white border-r border-slate-200 flex flex-col">
        <div className="p-6">
          <h1 className="text-2xl font-bold text-indigo-900 tracking-tight">INDUBINDU</h1>
          <p className="text-xs text-slate-500 mt-1 uppercase tracking-wider font-semibold">Manufacturing Console</p>
        </div>
        <nav className="flex-1 px-4 space-y-1">
          <NavItem id="overview" icon={LayoutDashboard} label="Overview" />
          <NavItem id="orders" icon={ShoppingBag} label="Orders" />
          <NavItem id="manufacturing" icon={Scissors} label="Manufacturing" />
          <NavItem id="inventory" icon={Box} label="Inventory" />
          <NavItem id="workers" icon={Users} label="Workers" />
        </nav>
        <div className="p-4 border-t border-slate-100">
          <div className="flex items-center gap-3 px-2 mb-4">
            <div className="w-8 h-8 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold text-sm">
              {user.name.charAt(0)}
            </div>
            <div>
              <p className="text-sm font-medium text-slate-900">{user.name}</p>
              <p className="text-xs text-slate-500 capitalize">{user.role}</p>
            </div>
          </div>
          <button onClick={logout} className="w-full flex items-center justify-center gap-2 px-4 py-2 text-sm text-red-600 bg-red-50 hover:bg-red-100 rounded-lg transition">
            <LogOut className="w-4 h-4" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col overflow-hidden">
        <header className="bg-white border-b border-slate-200 px-8 py-4 flex items-center justify-between">
          <h2 className="text-xl font-semibold capitalize">{activeTab}</h2>
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input 
              type="text" 
              placeholder="Search..." 
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 pr-4 py-2 bg-slate-100 border-transparent rounded-lg text-sm focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none w-64 transition"
            />
          </div>
        </header>

        <div className="flex-1 overflow-auto p-8">
          {activeTab === 'overview' && <OverviewTab payload={payload} />}
          {activeTab === 'orders' && <OrdersTab payload={payload} search={search} onRefresh={loadDashboard} user={user} />}
          {activeTab === 'manufacturing' && <ManufacturingTab orders={payload.allOrders} workers={payload.workers} />}
          {activeTab === 'inventory' && <InventoryTab fabrics={payload.fabricInventory} ready={payload.readyInventory} />}
          {activeTab === 'workers' && <WorkersTab workers={payload.workers} />}
        </div>
      </main>
    </div>
  );
}

function StatCard({ title, value, icon: Icon, colorClass, alert = false }: any) {
  return (
    <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm relative overflow-hidden">
      {alert && <div className="absolute top-0 right-0 w-16 h-16 bg-red-100 rotate-45 translate-x-8 -translate-y-8" />}
      <div className="flex items-center gap-4">
        <div className={`p-3 rounded-lg ${colorClass}`}><Icon className="w-6 h-6" /></div>
        <div>
          <p className="text-sm font-medium text-slate-500">{title}</p>
          <h4 className="text-2xl font-bold text-slate-900 mt-1">{value}</h4>
        </div>
      </div>
    </div>
  );
}

function OverviewTab({ payload }: { payload: DashboardPayload }) {
  const { stats } = payload;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <StatCard title="Total Orders" value={stats.totalOrders} icon={ShoppingBag} colorClass="bg-blue-50 text-blue-600" />
        <StatCard title="In Manufacturing" value={stats.inManufacturing} icon={Factory} colorClass="bg-indigo-50 text-indigo-600" />
        <StatCard title="Ready to Ship" value={stats.readyToShip} icon={Package} colorClass="bg-emerald-50 text-emerald-600" />
        <StatCard title="Fabric Alerts" value={stats.lowFabricAlerts} icon={AlertCircle} colorClass="bg-red-50 text-red-600" alert={stats.lowFabricAlerts > 0} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-8">
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
          <h3 className="text-lg font-semibold mb-4 flex items-center gap-2"><Clock className="w-5 h-5 text-amber-500" /> Pending Confirmations</h3>
          <div className="space-y-3">
            <div className="flex justify-between items-center p-4 bg-slate-50 rounded-lg border border-slate-100">
              <span className="font-medium text-slate-700">COD Pending</span>
              <span className="bg-white px-3 py-1 rounded-md shadow-sm font-bold text-amber-600">{stats.codPending}</span>
            </div>
            <div className="flex justify-between items-center p-4 bg-slate-50 rounded-lg border border-slate-100">
              <span className="font-medium text-slate-700">Prepaid Pending</span>
              <span className="bg-white px-3 py-1 rounded-md shadow-sm font-bold text-indigo-600">{stats.prepaidPending}</span>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
          <h3 className="text-lg font-semibold mb-4 flex items-center gap-2"><Truck className="w-5 h-5 text-emerald-500" /> Fulfillment Status</h3>
          <div className="space-y-3">
             <div className="flex justify-between items-center p-4 bg-slate-50 rounded-lg border border-slate-100">
              <span className="font-medium text-slate-700">Shipped</span>
              <span className="bg-white px-3 py-1 rounded-md shadow-sm font-bold text-emerald-600">{stats.shipped}</span>
            </div>
            <div className="flex justify-between items-center p-4 bg-slate-50 rounded-lg border border-slate-100">
              <span className="font-medium text-slate-700">Delivered</span>
              <span className="bg-white px-3 py-1 rounded-md shadow-sm font-bold text-blue-600">{stats.delivered}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

import React from "react";

function OrdersTab({ payload, search, onRefresh, user }: { payload: DashboardPayload, search: string, onRefresh: () => void, user: SessionUser }) {
  const [tab, setTab] = useState<"cod" | "prepaid" | "all">("cod");
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);

  const handleAction = async (orderId: string, action: string, updates: any = {}) => {
    if (!confirm(`Are you sure you want to ${action} this order?`)) return;
    try {
      await apiPatch(`/api/orders/${orderId}`, { action, ...updates });
      onRefresh();
    } catch (err: any) {
      alert(err.message || "Action failed");
    }
  };
  
  const handleEditAddress = (order: OrderRow) => {
    const newAddress = prompt("Edit Address", order.address || "");
    if (newAddress && newAddress !== order.address) handleAction(order.id, "update", { address: newAddress });
  };

  const handleUpdateItemNote = async (itemId: string, currentNote: string) => {
    const newNote = prompt("Update Item Note", currentNote || "");
    if (newNote !== null && newNote !== currentNote) {
      try {
        await apiPatch(`/api/items/${itemId}`, { itemNotes: newNote });
        onRefresh();
      } catch (err: any) {
        alert(err.message || "Failed to update item note");
      }
    }
  };

  const base = tab === "cod" ? payload.codPendingOrders : tab === "prepaid" ? payload.prepaidPendingOrders : payload.allOrders;
  const filtered = base.filter(o => 
    o.orderNumber.toLowerCase().includes(search.toLowerCase()) || 
    o.customer.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-4">
      <div className="flex gap-2 border-b border-slate-200 pb-2">
        <button onClick={() => setTab("cod")} className={`px-4 py-2 font-medium rounded-t-lg ${tab === "cod" ? "bg-indigo-50 border-b-2 border-indigo-600 text-indigo-700" : "text-slate-600 hover:bg-slate-50"}`}>COD Pending ({payload.stats.codPending})</button>
        <button onClick={() => setTab("prepaid")} className={`px-4 py-2 font-medium rounded-t-lg ${tab === "prepaid" ? "bg-indigo-50 border-b-2 border-indigo-600 text-indigo-700" : "text-slate-600 hover:bg-slate-50"}`}>Prepaid Pending ({payload.stats.prepaidPending})</button>
        <button onClick={() => setTab("all")} className={`px-4 py-2 font-medium rounded-t-lg ${tab === "all" ? "bg-indigo-50 border-b-2 border-indigo-600 text-indigo-700" : "text-slate-600 hover:bg-slate-50"}`}>All Orders ({payload.stats.totalOrders})</button>
      </div>
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <table className="w-full text-left text-sm text-slate-600">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 uppercase font-semibold text-xs tracking-wider">
            <tr>
              <th className="px-6 py-4">Order / Contact</th>
              <th className="px-6 py-4">Items / Value</th>
              <th className="px-6 py-4">Status</th>
              <th className="px-6 py-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map(o => {
              const isExpanded = expandedOrderId === o.id;
              return (
              <React.Fragment key={o.id}>
              <tr className="hover:bg-slate-50 transition">
                <td className="px-6 py-4">
                  <span className="font-bold text-indigo-600 mb-1 block">#{o.orderNumber}</span>
                  <span className="font-medium text-slate-900 block">{o.customer}</span>
                  <span className="text-xs text-slate-500 block">{o.phone || "No phone"}</span>
                  {tab === "cod" && <button onClick={() => handleEditAddress(o)} className="text-xs text-blue-600 underline mt-1">Edit Address</button>}
                </td>
                <td className="px-6 py-4">
                  <span className="font-bold text-slate-900 block">₹{o.orderValue}</span>
                  <span className="text-xs text-slate-500">{o.items.length} items</span>
                </td>
                <td className="px-6 py-4 text-xs font-medium">
                   <span className={`px-2 py-1 rounded-full mb-1 inline-block ${o.paymentType === "cod" ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700"}`}>{o.paymentType.toUpperCase()}</span>
                   <br/>
                   <span className="px-2 py-1 rounded-full bg-slate-100 text-slate-700">{o.status}</span>
                </td>
                <td className="px-6 py-4 text-right space-x-2">
                  {tab === "cod" && o.status === "pendingConfirmation" && (
                    <>
                      <button onClick={() => handleAction(o.id, "confirm")} className="bg-indigo-600 text-white px-3 py-1.5 rounded shadow-sm text-xs font-medium hover:bg-indigo-700">Confirm Order</button>
                      <button onClick={() => handleAction(o.id, "cancel")} className="bg-red-50 text-red-600 px-3 py-1.5 rounded shadow-sm text-xs font-medium hover:bg-red-100">Cancel</button>
                    </>
                  )}
                  {tab === "prepaid" && o.status === "pendingConfirmation" && (
                    <>
                      <button onClick={() => handleAction(o.id, "verify-size")} className="bg-emerald-600 text-white px-3 py-1.5 rounded shadow-sm text-xs font-medium hover:bg-emerald-700">Verify Size</button>
                      <button onClick={() => handleAction(o.id, "confirm")} className="bg-indigo-600 text-white px-3 py-1.5 rounded shadow-sm text-xs font-medium hover:bg-indigo-700">Send to Manufacturing</button>
                      <button onClick={() => handleAction(o.id, "cancel")} className="bg-red-50 text-red-600 px-3 py-1.5 rounded shadow-sm text-xs font-medium hover:bg-red-100">Cancel</button>
                    </>
                  )}
                  <button onClick={() => setExpandedOrderId(isExpanded ? null : o.id)} className="bg-slate-100 text-slate-700 px-3 py-1.5 rounded shadow-sm text-xs font-medium hover:bg-slate-200">{isExpanded ? "Hide Details" : "View Details"}</button>
                </td>
              </tr>
              {isExpanded && (
                <tr className="bg-slate-50 border-b border-slate-200">
                  <td colSpan={4} className="px-8 py-6">
                    <div className="text-sm text-slate-700 max-w-3xl">
                      <div className="mb-4">
                        <span className="font-semibold text-slate-900 block mb-1">Order Notes:</span>
                        <p className="text-slate-600 italic">{o.orderNotes || "No notes for this order."}</p>
                      </div>
                      <div>
                        <span className="font-semibold text-slate-900 block mb-2">Items inside Order:</span>
                        <ul className="space-y-3">
                          {o.items.map(item => (
                            <li key={item.id} className="bg-white p-4 rounded border border-slate-200 shadow-sm flex justify-between items-start">
                              <div>
                                <p className="font-medium text-slate-900">{item.productName} <span className="text-xs text-slate-500 ml-2">SKU: {item.sku} | Size: {item.size}</span></p>
                                <p className="text-xs text-slate-600 mt-1"><span className="font-semibold">Current Note:</span> <span className="italic">{item.itemNotes || "None"}</span></p>
                              </div>
                              <button onClick={() => handleUpdateItemNote(item.id, item.itemNotes || "")} className="text-xs text-indigo-600 hover:text-indigo-800 font-medium">Add/Edit Note</button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </td>
                </tr>
              )}
              </React.Fragment>
            )})}
            {filtered.length === 0 && (
              <tr><td colSpan={4} className="px-6 py-8 text-center text-slate-500">No orders found.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ManufacturingTab({ orders, workers }: { orders: OrderRow[], workers: Worker[] }) {
  const activeItems = orders.flatMap(o => o.items.map(i => ({...i, orderNumber: o.orderNumber}))).filter(i => STAGES.includes(i.currentStage) && !['shipped', 'delivered'].includes(i.currentStage));
  
  return (
    <div className="space-y-6">
      <div className="flex gap-4">
        {['Cutting', 'Stitching', 'Handwork', 'QC', 'Packaging'].map(stage => {
          const count = activeItems.filter(i => i.currentStage.toLowerCase().includes(stage.toLowerCase())).length;
          return (
            <div key={stage} className="bg-white px-5 py-4 flex-1 rounded-xl border border-slate-200 shadow-sm border-t-4 border-t-indigo-500">
              <p className="text-xs text-slate-500 uppercase tracking-wider font-semibold mb-1">{stage}</p>
              <p className="text-2xl font-bold text-slate-900">{count}</p>
            </div>
          )
        })}
      </div>
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden mt-6">
        <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-semibold text-xs tracking-wider">
              <tr>
                <th className="px-6 py-4">Item</th>
                <th className="px-6 py-4">Order</th>
                <th className="px-6 py-4">Current Stage</th>
                <th className="px-6 py-4">Worker</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {activeItems.slice(0, 50).map(i => (
                <tr key={i.id} className="hover:bg-slate-50">
                  <td className="px-6 py-4 font-medium text-slate-900">{i.productName} <span className="block text-xs text-slate-500 font-normal">SKU: {i.sku} • Size: {i.size}</span></td>
                  <td className="px-6 py-4 text-indigo-600 font-medium">#{i.orderNumber}</td>
                  <td className="px-6 py-4"><span className="px-2 py-1 rounded bg-slate-100 text-slate-700 text-xs font-medium border border-slate-200">{i.currentStage}</span></td>
                  <td className="px-6 py-4 text-slate-500">{i.assignedWorkerName || 'Unassigned'}</td>
                </tr>
              ))}
            </tbody>
        </table>
      </div>
    </div>
  );
}

function InventoryTab({ fabrics, ready }: { fabrics: FabricRow[], ready: InventoryRow[] }) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
      <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50"><h3 className="font-semibold text-slate-800">Fabric Inventory</h3></div>
        <div className="divide-y divide-slate-100 p-2">
          {fabrics.map(f => (
            <div key={f.id} className="p-4 hover:bg-slate-50 rounded-lg">
              <div className="flex justify-between items-center mb-2">
                <span className="font-medium text-slate-900">{f.fabricName}</span>
                <span className={`text-sm font-bold ${f.stockMeters <= f.lowStockThreshold ? 'text-red-600' : 'text-emerald-600'}`}>{f.stockMeters}m</span>
              </div>
              <div className="w-full bg-slate-100 rounded-full h-2">
                <div className={`h-2 rounded-full ${f.stockMeters <= f.lowStockThreshold ? 'bg-red-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min((f.stockMeters / (f.lowStockThreshold * 3)) * 100, 100)}%` }}></div>
              </div>
              <p className="text-xs text-slate-500 mt-2">Threshold: {f.lowStockThreshold}m</p>
            </div>
          ))}
        </div>
      </div>
      <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50"><h3 className="font-semibold text-slate-800">Ready Inventory</h3></div>
        <table className="w-full text-left text-sm text-slate-600">
           <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 text-xs">
              <tr><th className="px-6 py-3">SKU</th><th className="px-6 py-3">Size</th><th className="px-6 py-3">Qty</th><th className="px-6 py-3">Source</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ready.map(r => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-6 py-3 font-medium text-slate-900">{r.sku}</td>
                  <td className="px-6 py-3">{r.size}</td><td className="px-6 py-3 font-bold">{r.quantity}</td>
                  <td className="px-6 py-3"><span className="px-2 py-1 bg-slate-100 text-slate-600 rounded text-xs">{r.source}</span></td>
                </tr>
              ))}
            </tbody>
        </table>
      </div>
    </div>
  );
}

function WorkersTab({ workers }: { workers: Worker[] }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
      {workers.map(w => (
        <div key={w.id} className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 flex items-start gap-4 hover:border-indigo-300 transition">
          <div className="w-12 h-12 rounded-full bg-indigo-50 flex items-center justify-center text-indigo-600 font-bold text-lg">
            {w.name.charAt(0)}
          </div>
          <div className="flex-1">
            <h4 className="font-bold text-slate-900">{w.name}</h4>
            <span className="inline-block px-2 py-0.5 mt-1 bg-slate-100 text-slate-600 rounded text-xs font-medium capitalize">{w.role}</span>
            <div className="mt-4 grid grid-cols-2 gap-2 text-sm border-t border-slate-100 pt-4">
              <div><p className="text-slate-500 text-xs mb-1">Active Tasks</p><p className="font-bold text-slate-800">{w.activeItems}</p></div>
              <div><p className="text-slate-500 text-xs mb-1">Done Today</p><p className="font-bold text-emerald-600">{w.completedToday}</p></div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
