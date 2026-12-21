import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Award,
  Search,
  UserPlus,
  CreditCard,
  Receipt,
  Gift,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Printer,
  DollarSign,
  QrCode,
  User,
  ShieldCheck,
  X,
  Clock,
  History,
  Check,
  Eye,
  AlertCircle,
  FileText,
  HelpCircle,
  ChevronRight,
  Store,
  TicketPercent,
  Copy,
  ExternalLink,
  Bell,
  Volume2,
  Camera,
  BarChart3,
  LogOut,
  RefreshCw,
  Menu,
  Plus,
  Send,
  Tag,
  TrendingUp,
  Percent,
  Package,
  ShoppingCart,
  Trash2,
  Edit3,
  Sliders,
  Wallet,
  Calculator,
  Palette,
  Megaphone,
  Users,
  Calendar,
  BellRing,
  Loader2,
  Star,
  Scissors,
  Coffee,
  Utensils,
  ShoppingBag,
  Gem,
  Heart,
  Crown,
  PawPrint,
  Flower2,
  Flame,
  Wrench,
  Smartphone,
  Maximize2,
  Minimize2,
  ArrowRight
} from 'lucide-react';
import QRCodeDisplay from './QRCodeDisplay';
import StoreQrPrintStand from './StoreQrPrintStand';
import QRCameraScanner from './QRCameraScanner';
import StoreOnboardingModal from './StoreOnboardingModal';
import StoreProfileModal from './StoreProfileModal';
import StoreLogoBadge from './StoreLogoBadge';
import StoreSubscriptionPaywallView from './StoreSubscriptionPaywallView';
import AiSalesStrategistPanel from './AiSalesStrategistPanel';
import {
  getStoreSubscriptionDetails,
  isStoreSubscriptionBlocked,
  calculateRedemptionCommission,
  MAX_STAMPS_PER_CARD,
  WELCOME_GIFT_STAMPS
} from '../utils/subscriptionUtils';
import {
  BarChartCard,
  DonutBreakdownCard,
  buildLastNDaysBuckets,
  toDayKey,
  findAbsentRecurrentClients
} from './AnalyticsCharts';
import { processReferralStampBonus } from '../utils/referralUtils';
import { checkDuplicateClient } from '../utils/clientValidation';
import { removeProduct, saveReward, saveClient, saveRedemption, saveMovement, callFidelyApproveStamp, callFidelyCompleteRedemption } from '../firebase/firestoreService';
import { db, rtdb } from '../firebase/config';
import { doc, setDoc, updateDoc, collection, query, where, onSnapshot } from 'firebase/firestore';
import { ref as dbRef, set as dbSet, update as dbUpdate, onValue as dbOnValue } from 'firebase/database';

export default function POSView({
  stores = [],
  selectedStore: propSelectedStore,
  onSelectStore,
  setStores,
  clients,
  setClients,
  purchases,
  setPurchases,
  products = [],
  setProducts,
  movements,
  setMovements,
  rewards = [],
  setRewards,
  redemptions,
  setRedemptions,
  config,
  onNotify,
  onLogout,
  onNavigate,
  currentUser,
  firebaseStatus,
  onOpenFirebaseModal,
  isFetchingRate,
  onRefreshDolarRate,
  dolarRateInfo
}) {
  // Bloqueo estricto: la tienda autenticada solo puede operar su propio local
  const selectedStore = (currentUser?.role === 'POS' && currentUser?.store)
    ? (stores.find(s => s.id === currentUser.store.id) || currentUser.store)
    : (propSelectedStore || stores[0] || {
      id: 'STR-01',
      name: 'Tienda Principal',
      city: 'Caracas',
      manager: 'Cajero en Turno'
    });
  // Si la tienda entra por primera vez o no ha configurado su tarjeta, la vista principal es 'CARD_SETUP'
  const [activeTab, setActiveTab] = useState(() => {
    try {
      const storeObj = propSelectedStore || stores[0];
      const isCardSet = Boolean(
        (storeObj?.hasConfiguredCard || storeObj?.cardConfiguredAt || (storeObj?.id && localStorage.getItem(`fidely_card_configured_${storeObj.id}`))) &&
        Array.isArray(storeObj?.stampRewards) &&
        storeObj.stampRewards.length > 0
      );
      return isCardSet ? 'REGISTER_SALE' : 'CARD_SETUP';
    } catch (e) {
      return 'CARD_SETUP';
    }
  });
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [showStoreOnboarding, setShowStoreOnboarding] = useState(false);
  const [showStoreProfileModal, setShowStoreProfileModal] = useState(() => {
    try {
      const storeObj = propSelectedStore || stores[0];
      const isCardSet = Boolean(
        (storeObj?.hasConfiguredCard || storeObj?.cardConfiguredAt || (storeObj?.id && localStorage.getItem(`fidely_card_configured_${storeObj.id}`))) &&
        Array.isArray(storeObj?.stampRewards) &&
        storeObj.stampRewards.length > 0
      );
      return !isCardSet; // Abre automáticamente si es primera vez o no ha configurado su tarjeta
    } catch (e) {
      return false;
    }
  });

  // Estado del Checklist de Primeros Pasos del Comercio (Setup Wizard)
  const [showSetupChecklist, setShowSetupChecklist] = useState(() => {
    try {
      const storeObj = propSelectedStore || stores[0];
      return localStorage.getItem(`fidely_hide_setup_checklist_${storeObj?.id}`) !== 'true';
    } catch (e) {
      return true;
    }
  });

  const [hasDownloadedQr, setHasDownloadedQr] = useState(() => {
    try {
      const storeObj = propSelectedStore || stores[0];
      return localStorage.getItem(`fidely_qr_printed_${storeObj?.id}`) === 'true';
    } catch (e) {
      return false;
    }
  });

  useEffect(() => {
    if (activeTab === 'QR_DISPLAY' && (propSelectedStore?.id || stores[0]?.id)) {
      const storeId = propSelectedStore?.id || stores[0]?.id;
      setHasDownloadedQr(true);
      try {
        localStorage.setItem(`fidely_qr_printed_${storeId}`, 'true');
      } catch (e) { }
    }
  }, [activeTab, propSelectedStore?.id, stores]);

  const [shiftSearchQuery, setShiftSearchQuery] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [identifiedClient, setIdentifiedClient] = useState(null);

  // Modo POS Móvil (Área intuitiva y simple para teléfonos y mostrador)
  const [isMobilePosMode, setIsMobilePosMode] = useState(() => {
    try {
      const saved = localStorage.getItem('fidely_pos_mobile_mode');
      if (saved !== null) return saved === 'true';
      // Por defecto en pantallas móviles o táctiles (<= 768px), entra directo al Modo POS Móvil
      if (typeof window !== 'undefined' && window.innerWidth <= 768) return true;
      return false;
    } catch (e) {
      return false;
    }
  });
  const [mobilePosTab, setMobilePosTab] = useState('QR'); // 'QR' | 'REQUESTS'
  const [isQrFullScreen, setIsQrFullScreen] = useState(false);
  const [showPrintStandModal, setShowPrintStandModal] = useState(false);

  // New sale state
  const [currency, setCurrency] = useState('USD');
  const [amountInput, setAmountInput] = useState('');
  const [invoiceRef, setInvoiceRef] = useState('');
  const [completedTicket, setCompletedTicket] = useState(null);

  // Accounting Invoicing & Cart State (Bimoneda)
  // Ocultado temporalmente por solicitud: modo rápido directo activo por defecto
  const [billingMode, setBillingMode] = useState('QUICK'); // 'QUICK' | 'ITEMS'
  const [cartItems, setCartItems] = useState([]); // [{ id, name, code, category, quantity, priceUsd, taxType }]
  const [productSearch, setProductSearch] = useState('');
  const [productCategoryFilter, setProductCategoryFilter] = useState('ALL');

  // Modal Ítem Libre / Concepto Manual
  const [showQuickItemModal, setShowQuickItemModal] = useState(false);
  const [quickItemForm, setQuickItemForm] = useState({
    name: '',
    priceUsd: '',
    quantity: 1,
    taxType: 'GRAVABLE_16'
  });

  // Modal Pagos Mixtos (Split Payments en $ y Bs.)
  const [showSplitPaymentModal, setShowSplitPaymentModal] = useState(false);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState('cashVes'); // 'cashUsd' | 'cashVes' | 'posDebitVes' | 'pagoMovilVes' | 'zelleUsd' | 'transferVes' | 'MIXED'
  const [mixedActiveMethods, setMixedActiveMethods] = useState(['cashVes']);
  const [paymentBreakdown, setPaymentBreakdown] = useState({
    cashUsd: '',
    cashVes: '',
    posDebitVes: '',
    pagoMovilVes: '',
    pagoMovilRef: '',
    zelleUsd: '',
    zelleRef: '',
    transferVes: '',
    transferRef: ''
  });

  // Modal Catálogo de Productos y Servicios
  const [showProductModal, setShowProductModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [productForm, setProductForm] = useState({
    code: '',
    name: '',
    category: 'Servicio',
    priceUsd: 10,
    taxType: 'GRAVABLE_16',
    isService: true,
    stock: 100
  });

  // Quick client modal
  const [showNewClientModal, setShowNewClientModal] = useState(false);
  const [newClientForm, setNewClientForm] = useState({ name: '', phone: '', docId: '', email: '' });

  // Direct discount application in POS
  const [applyLocalDiscountUsd, setApplyLocalDiscountUsd] = useState(0);
  const [wantsApplyCoupon, setWantsApplyCoupon] = useState(false);
  const [showStoreClientsList, setShowStoreClientsList] = useState(false);

  // Pre-approved QR credit applied to current sale in POS
  const [approvedQrCredit, setApprovedQrCredit] = useState(null);
  // Promotional or discount coupon chosen by cashier to apply to sale
  const [selectedSaleCoupon, setSelectedSaleCoupon] = useState(null);

  // Store Internal ROI Simulator State
  const [roiSalesVolume, setRoiSalesVolume] = useState(15000);
  const [roiAvgTicket, setRoiAvgTicket] = useState(50);

  // Return modal state
  const [returnModalPurchase, setReturnModalPurchase] = useState(null);
  const [returnType, setReturnType] = useState('TOTAL');
  const [returnAmount, setReturnAmount] = useState('');
  const [returnReason, setReturnReason] = useState('Devolución de producto');

  // In-Store QR Redemption States
  const [selectedPendingRedemption, setSelectedPendingRedemption] = useState(null);
  const [showStoreQrModal, setShowStoreQrModal] = useState(false);
  const [showPosCameraScanner, setShowPosCameraScanner] = useState(false);
  const [scannedClientForStamp, setScannedClientForStamp] = useState(null);
  const [isApprovingDirectStamp, setIsApprovingDirectStamp] = useState(false);
  const [showRejectForm, setShowRejectForm] = useState(false);
  const [rejectionReasonInput, setRejectionReasonInput] = useState('');
  const [showClientStampsHistoryModal, setShowClientStampsHistoryModal] = useState(false);

  // Store custom reward proposal state
  const [showProposeRewardModal, setShowProposeRewardModal] = useState(false);
  const [rewardSubTab, setRewardSubTab] = useState('REDEEM'); // 'REDEEM' | 'STORE_CATALOG'
  const [rewardProposalForm, setRewardProposalForm] = useState({
    title: '',
    description: '',
    category: 'Cortesía',
    pointsCost: 100,
    stampsCost: 6, // Cantidad de sellos requeridos para canjear en la cartilla
    nominalValueUsd: 6.00,
    validityDays: 30,
    availableStock: 50
  });

  // Store Broadcast Promotions State
  const [promoForm, setPromoForm] = useState({
    title: '',
    message: '',
    imageUrl: '',
    badgeType: 'PROMO',
    isUnlimited: false, // true: sin límite de personas, false: cupo limitado
    totalStock: 20,
    validityType: 'UNTIL_DATE', // 'SINGLE_DAY' | 'UNTIL_DATE'
    validityDate: new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10), // por defecto 3 días
  });
  const [isSendingPromo, setIsSendingPromo] = useState(false);
  const [storePromotionsList, setStorePromotionsList] = useState([]);
  const [promoSubTab, setPromoSubTab] = useState('ACTIVES'); // 'ACTIVES' | 'HISTORY'
  const [promoToEnd, setPromoToEnd] = useState(null);
  const [isEndingPromo, setIsEndingPromo] = useState(false);
  const [promoToResend, setPromoToResend] = useState(null);

  // Fallback safe selected store & live current store object
  const safeStore = selectedStore || stores[0] || { id: 'STR-01', name: 'Tienda Principal', city: 'Caracas' };
  const currentStoreObj = stores.find(s => s.id === safeStore.id) || safeStore;

  // Estado de si la membresía de la tienda requiere pago (período de prueba vencido o sin prueba gratuita)
  const isSubscriptionBlocked = isStoreSubscriptionBlocked(currentStoreObj, config);

  // Estado de si la tienda ya configuró su tarjeta
  const isCardConfigured = Boolean(
    (currentStoreObj?.hasConfiguredCard || currentStoreObj?.cardConfiguredAt || localStorage.getItem(`fidely_card_configured_${currentStoreObj?.id}`)) &&
    Array.isArray(currentStoreObj?.stampRewards) &&
    currentStoreObj.stampRewards.length > 0
  );

  // Detalles de membresía de la tienda actual
  const storeSubDetails = getStoreSubscriptionDetails(currentStoreObj, config, dolarRateInfo);

  // Contador de pasos completados en el Checklist de Primeros Pasos del Comercio
  const completedStepsCount = [
    isCardConfigured,
    hasDownloadedQr,
    Boolean((purchases || []).some(p => p.storeId === currentStoreObj?.id || p.storeId === safeStore?.id))
  ].filter(Boolean).length;

  // Monto mínimo de compra para generar sello definido por la tienda (o fallback config)
  const storeMinPurchase = parseFloat(
    currentStoreObj?.minPurchaseForStamp ??
    currentStoreObj?.minPurchaseUsd ??
    safeStore?.minPurchaseForStamp ??
    safeStore?.minPurchaseUsd ??
    config?.minPurchaseUsd ??
    5.0
  );

  // Alertas / Comunicados Oficiales de la Administración para Comercios
  const [liveAdminAlert, setLiveAdminAlert] = useState(null);
  const [dismissedAdminAlerts, setDismissedAdminAlerts] = useState(() => {
    try {
      const stored = localStorage.getItem(`fidely_dismissed_admin_alerts_${currentStoreObj?.id}`);
      return stored ? JSON.parse(stored) : [];
    } catch (e) {
      return [];
    }
  });

  // Escuchar comunicados oficiales de la administración en tiempo real desde Firestore y RTDB
  useEffect(() => {
    if (!db) return;
    const unsub = onSnapshot(collection(db, 'admin_store_announcements'), (snap) => {
      const list = [];
      snap.forEach(d => list.push({ ...d.data(), id: d.id }));
      list.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

      const applicable = list.find(a =>
        a.scope === 'ALL_STORES' ||
        a.targetStoreId === safeStore?.id ||
        a.targetStoreId === currentStoreObj?.id ||
        (safeStore?.firebaseUid && a.targetStoreId === safeStore.firebaseUid)
      );

      if (applicable) {
        setLiveAdminAlert(applicable);
      }
    }, (err) => console.warn('[POS] Error escuchando comunicados admin:', err));

    return () => unsub();
  }, [safeStore?.id, currentStoreObj?.id, safeStore?.firebaseUid]);

  const activeAdminAlert = useMemo(() => {
    const alert = liveAdminAlert || currentStoreObj?.lastAdminAlert;
    if (!alert || !alert.id) return null;
    if (dismissedAdminAlerts.includes(alert.id)) return null;
    return alert;
  }, [liveAdminAlert, currentStoreObj?.lastAdminAlert, dismissedAdminAlerts]);

  const handleDismissAdminAlert = (alertId) => {
    setDismissedAdminAlerts(prev => {
      const next = [...prev, alertId];
      try {
        localStorage.setItem(`fidely_dismissed_admin_alerts_${currentStoreObj?.id}`, JSON.stringify(next));
      } catch (e) { }
      return next;
    });
  };

  // Helper para renderizar iconos de sellos con calidad vectorial profesional
  const renderStampIconHelper = (iconKey, size = 18, color = '#FFFFFF') => {
    if (!iconKey) return <Star size={size} color={color} fill={color} strokeWidth={1.5} />;
    const key = String(iconKey).trim().toLowerCase();
    switch (key) {
      case 'scissors':
      case 'barberia':
      case 'tijera':
        return <Scissors size={size} color={color} strokeWidth={2.4} />;
      case 'tattoo':
      case 'tatto':
      case 'arte':
        return <Palette size={size} color={color} strokeWidth={2.4} />;
      case 'coffee':
      case 'cafe':
        return <Coffee size={size} color={color} strokeWidth={2.4} />;
      case 'utensils':
      case 'restaurant':
      case 'restaurante':
        return <Utensils size={size} color={color} strokeWidth={2.4} />;
      case 'shopping-bag':
      case 'boutique':
      case 'bag':
        return <ShoppingBag size={size} color={color} strokeWidth={2.4} />;
      case 'gem':
      case 'joyeria':
        return <Gem size={size} color={color} strokeWidth={2.4} />;
      case 'heart':
      case 'belleza':
        return <Heart size={size} color={color} fill={color} strokeWidth={1.5} />;
      case 'crown':
      case 'vip':
        return <Crown size={size} color={color} strokeWidth={2.4} />;
      case 'paw':
      case 'mascotas':
        return <PawPrint size={size} color={color} strokeWidth={2.4} />;
      case 'flower':
      case 'flor':
        return <Flower2 size={size} color={color} strokeWidth={2.4} />;
      case 'flame':
      case 'fuego':
      case 'grill':
        return <Flame size={size} color={color} strokeWidth={2.4} />;
      case 'wrench':
      case 'taller':
        return <Wrench size={size} color={color} strokeWidth={2.4} />;
      case 'sparkle':
      case 'sparkles':
        return <Sparkles size={size} color={color} strokeWidth={2.4} />;
      case 'star':
      case 'estrella':
        return <Star size={size} color={color} fill={color} strokeWidth={1.5} />;
      default:
        if (key.length <= 4) {
          return <span style={{ fontSize: `${Math.round(size * 1.1)}px`, lineHeight: 1 }}>{iconKey}</span>;
        }
        return <Star size={size} color={color} fill={color} strokeWidth={1.5} />;
    }
  };

  const getStampIconLabel = (iconKey) => {
    if (!iconKey) return '⭐ Estrella';
    const key = String(iconKey).trim().toLowerCase();
    switch (key) {
      case 'scissors': return '✂️ Barbería (Tijera)';
      case 'tattoo':
      case 'tatto': return '🎨 Tattoo Estudio';
      case 'coffee': return '☕ Café & Bakery';
      case 'utensils': return '🍽️ Gastronomía';
      case 'shopping-bag': return '🛍️ Moda & Boutique';
      case 'gem': return '💎 Joyería & Accesorios';
      case 'heart': return '❤️ Belleza & Cuidado';
      case 'crown': return '👑 VIP / Corona';
      case 'paw': return '🐾 Mascotas & Pet';
      case 'flower': return '🌸 Orgánico / Estética';
      case 'flame': return '🔥 Parrilla / Comida';
      case 'wrench': return '🔧 Taller & Mecánica';
      case 'sparkle':
      case 'sparkles': return '✨ Destello';
      case 'star': return '⭐ Estrella Oficial';
      default: return iconKey.length <= 4 ? iconKey : '⭐ Sello Oficial';
    }
  };

  // Audience: Clientes que tienen la tarjeta de fidelización de ESTA tienda
  const clientsWithStoreCard = useMemo(() => {
    if (!clients || !currentStoreObj) return [];
    return clients.filter(c => {
      const cards = c.loyaltyCards || [];
      return Array.isArray(cards) && cards.some(card => {
        const cId = (card.storeId || card.id || '').toString().trim();
        return cId === String(currentStoreObj.id).trim();
      });
    });
  }, [clients, currentStoreObj]);
  // Políticas y Límites configurados por el Administrador (Global o Tienda)
  const monthlyLimit = currentStoreObj.maxMonthlyPush ?? (config?.unlimitedPushPerStore ? 0 : (config?.maxMonthlyPushPerStore ?? 4));
  const maxRecipientsCap = currentStoreObj.maxPushRecipients ?? (config?.unlimitedRecipientsPerPush ? 0 : (config?.maxPushRecipientsPerBroadcast ?? 0));
  const allowResend = config?.allowPushResend !== false;
  const resendCooldownHours = config?.pushResendCooldownHours || 24;

  // Calcular cuántos envíos push ha realizado este local en el mes calendario actual
  const currentMonthPushesCount = useMemo(() => {
    const now = new Date();
    const cYear = now.getFullYear();
    const cMonth = now.getMonth();
    let count = 0;
    (storePromotionsList || []).forEach(p => {
      if (Array.isArray(p.pushHistory) && p.pushHistory.length > 0) {
        p.pushHistory.forEach(ts => {
          const d = new Date(ts);
          if (d.getFullYear() === cYear && d.getMonth() === cMonth) count++;
        });
      } else if (p.createdAt) {
        const d = new Date(p.createdAt);
        if (d.getFullYear() === cYear && d.getMonth() === cMonth) count++;
      }
    });
    return count;
  }, [storePromotionsList]);

  const isMonthlyLimitReached = monthlyLimit > 0 && currentMonthPushesCount >= monthlyLimit;
  const remainingPushesThisMonth = monthlyLimit > 0 ? Math.max(0, monthlyLimit - currentMonthPushesCount) : Infinity;

  // Reenviar notificación push de una promoción existente
  const handleResendPush = (promo) => {
    if (isSendingPromo) return;
    if (isMonthlyLimitReached) {
      onNotify(`Has alcanzado el límite de ${monthlyLimit} difusiones push este mes. Podrás volver a enviar a partir del 1° del próximo mes.`, 'warning');
      return;
    }

    // Validación de cooldown entre reenvíos
    if (promo.lastPushSentAt) {
      const hoursSinceLast = (Date.now() - new Date(promo.lastPushSentAt).getTime()) / (1000 * 60 * 60);
      if (hoursSinceLast < resendCooldownHours) {
        const remainingWait = Math.ceil(resendCooldownHours - hoursSinceLast);
        onNotify(`Para evitar saturar a tus clientes, debes esperar ${remainingWait} hora(s) antes de volver a enviar push de esta misma promoción.`, 'warning');
        return;
      }
    }

    setPromoToResend(promo);
  };

  const handleConfirmResendPush = async () => {
    if (!promoToResend || isSendingPromo) return;
    setIsSendingPromo(true);
    try {
      const promo = promoToResend;
      const nowIso = new Date().toISOString();
      const nowTimestamp = Date.now();
      const currentHistory = Array.isArray(promo.pushHistory) ? promo.pushHistory : (promo.createdAt ? [promo.createdAt] : []);
      const updatedHistory = [...currentHistory, nowIso];
      const newDispatches = (promo.totalPushDispatches || 1) + 1;

      // 1. Actualizar en Firestore
      const promoRef = doc(db, 'store_promotions', promo.id);
      await updateDoc(promoRef, {
        lastPushSentAt: nowIso,
        lastPushTrigger: nowTimestamp,
        pushHistory: updatedHistory,
        totalPushDispatches: newDispatches,
        status: 'ACTIVA'
      });

      // 2. Actualizar en RTDB -> dispara Cloud Function onTiendaPromocionPush
      if (rtdb) {
        const rtdbRef = dbRef(rtdb, `tiendas_promociones/${currentStoreObj.id}/${promo.id}`);
        await dbUpdate(rtdbRef, {
          lastPushSentAt: nowIso,
          lastPushTrigger: nowTimestamp,
          pushHistory: updatedHistory,
          totalPushDispatches: newDispatches,
          status: 'ACTIVA'
        });
      }

      onNotify(`🔔 ¡Notificación push reenviada con éxito a tus clientes fidelizados! (Envío ${newDispatches})`, 'success');
      setPromoToResend(null);
    } catch (err) {
      console.error('Error reenviando push:', err);
      onNotify('Error al reenviar la notificación push: ' + err.message, 'error');
    } finally {
      setIsSendingPromo(false);
    }
  };

  // Helper: Determina si una promoción está vencida o finalizada
  const isPromotionExpired = (promo) => {
    if (!promo) return false;
    const statusUpper = String(promo.status || '').toUpperCase().trim();
    if (['FINALIZADO', 'FINALIZADA', 'VENCIDO', 'VENCIDA', 'INACTIVO', 'INACTIVA', 'CANCELADO', 'CANCELADA', 'AGOTADO', 'AGOTADA'].includes(statusUpper)) {
      return true;
    }
    const now = new Date();
    if (promo.expiredAt) {
      const d = new Date(promo.expiredAt);
      if (!isNaN(d.getTime()) && now >= d) return true;
    }
    if (promo.expiresAt) {
      const d = new Date(promo.expiresAt);
      if (!isNaN(d.getTime()) && now > d) return true;
    }
    if (promo.validityDate) {
      const todayStr = now.toISOString().slice(0, 10);
      if (promo.validityDate < todayStr) return true;
    }
    if (!promo.isUnlimited && promo.remainingStock !== undefined && promo.remainingStock <= 0) {
      return true;
    }
    return false;
  };

  const activePromotionsList = useMemo(() => {
    return (storePromotionsList || []).filter(p => !isPromotionExpired(p));
  }, [storePromotionsList]);

  const expiredPromotionsList = useMemo(() => {
    return (storePromotionsList || []).filter(p => isPromotionExpired(p));
  }, [storePromotionsList]);

  // Helper: Formateo seguro de fechas para evitar "Invalid Date"
  const formatPromoDate = (dateVal, fallbackTimestamp) => {
    const val = dateVal || fallbackTimestamp;
    if (!val) return 'Reciente';
    let d;
    if (typeof val?.toDate === 'function') {
      d = val.toDate();
    } else if (val?.seconds) {
      d = new Date(val.seconds * 1000);
    } else if (val?._seconds) {
      d = new Date(val._seconds * 1000);
    } else if (typeof val === 'number') {
      d = new Date(val);
    } else {
      d = new Date(val);
    }
    if (isNaN(d.getTime())) return 'Reciente';
    return d.toLocaleDateString('es-VE', { day: '2-digit', month: 'short' });
  };

  // Finalizar manualmente una promoción activa (abre modal de confirmación elegante)
  const handleExpirePromotion = (promo) => {
    setPromoToEnd(promo);
  };

  const handleConfirmExpirePromotion = async () => {
    if (!promoToEnd || isEndingPromo) return;
    setIsEndingPromo(true);
    try {
      const promo = promoToEnd;
      const nowIso = new Date().toISOString();
      const promoRef = doc(db, 'store_promotions', promo.id);
      await updateDoc(promoRef, {
        status: 'FINALIZADO',
        expiredAt: nowIso,
        expiresAt: nowIso
      });
      if (rtdb) {
        const rtdbRef = dbRef(rtdb, `tiendas_promociones/${currentStoreObj.id}/${promo.id}`);
        await dbUpdate(rtdbRef, {
          status: 'FINALIZADO',
          expiredAt: nowIso,
          expiresAt: nowIso
        });
      }
      onNotify(`Promoción "${promo.title}" finalizada y guardada en el historial.`, 'info');
      setPromoToEnd(null);
    } catch (err) {
      console.error('Error finalizando promoción:', err);
      onNotify('Error al finalizar promoción: ' + err.message, 'error');
    } finally {
      setIsEndingPromo(false);
    }
  };

  // Reutilizar datos de una promoción vencida para redactar una nueva
  const handleReusePromotion = (promo) => {
    setPromoForm(prev => ({
      ...prev,
      title: promo.title || '',
      message: promo.message || '',
      badgeType: promo.badgeType || 'PROMO',
      imageUrl: promo.imageUrl || '',
      validityType: promo.validityType || 'UNTIL_DATE',
      validityDate: new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10),
      isUnlimited: promo.isUnlimited !== false,
      totalStock: promo.totalStock || 20
    }));
    setPromoSubTab('ACTIVES');
    window.scrollTo({ top: 400, behavior: 'smooth' });
    onNotify(`Datos de "${promo.title}" cargados en el formulario. Modifica lo que desees y publica.`, 'info');
  };


  // Escuchar historial de promociones y estado en vivo de cupones desde Firestore (y fallback RTDB)
  useEffect(() => {
    if (!currentStoreObj?.id || !db) return;
    try {
      const q = query(
        collection(db, 'store_promotions'),
        where('storeId', '==', String(currentStoreObj.id))
      );
      const unsubscribe = onSnapshot(q, (snapshot) => {
        const list = [];
        snapshot.forEach(docSnap => {
          list.push({ ...docSnap.data(), id: docSnap.id });
        });
        list.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        setStorePromotionsList(list);
      }, (err) => {
        console.warn('Error escuchando store_promotions en Firestore, intentando RTDB:', err);
        if (rtdb) {
          const storePromosRef = dbRef(rtdb, `tiendas_promociones/${currentStoreObj.id}`);
          dbOnValue(storePromosRef, (snap) => {
            if (snap.exists()) {
              const val = snap.val();
              const rtdbList = Object.keys(val).map(k => ({ id: k, ...val[k] }));
              rtdbList.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
              setStorePromotionsList(rtdbList);
            }
          });
        }
      });
      return () => unsubscribe();
    } catch (e) {
      console.warn('Error configurando listener de promociones:', e);
    }
  }, [currentStoreObj?.id]);

  const handlePublishPromotion = async (e) => {
    e.preventDefault();
    if (isSubscriptionBlocked) {
      if (onNotify) onNotify('⚠️ Para enviar y publicar promociones push debes adquirir una membresía de fidely PRO.', 'warning');
      setActiveTab('MEMBERSHIP');
      return;
    }
    if (!promoForm.title.trim() || !promoForm.message.trim()) {
      onNotify('Por favor ingresa un título y un mensaje para la promoción', 'warning');
      return;
    }

    const stock = promoForm.isUnlimited ? 999999 : (parseInt(promoForm.totalStock, 10) || 10);
    if (!promoForm.isUnlimited && stock <= 0) {
      onNotify('El límite de personas debe ser al menos 1', 'warning');
      return;
    }

    if (!promoForm.validityDate) {
      onNotify('Selecciona la fecha de vigencia del cupón', 'warning');
      return;
    }

    setIsSendingPromo(true);
    try {
      const promoId = `PROMO-${Date.now().toString().slice(-6)}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

      // Fecha exacta de expiración (23:59:59 del día de vigencia)
      const expiresAt = new Date(`${promoForm.validityDate}T23:59:59`).toISOString();

      const promoData = {
        id: promoId,
        storeId: currentStoreObj.id,
        storeName: currentStoreObj.name,
        storeLogo: (currentStoreObj.logo && currentStoreObj.logo.startsWith('http'))
          ? currentStoreObj.logo
          : (typeof window !== 'undefined' ? `${window.location.origin}/fidely_white_bg.png` : 'https://fidelyclub.net/fidely_white_bg.png'),
        title: promoForm.title.trim(),
        message: promoForm.message.trim(),
        imageUrl: (promoForm.imageUrl?.trim() && promoForm.imageUrl.trim().startsWith('http')) ? promoForm.imageUrl.trim() : null,
        badgeType: promoForm.badgeType || 'PROMO',
        isUnlimited: !!promoForm.isUnlimited,
        totalStock: stock,
        remainingStock: stock,
        claimedUserIds: [],
        claimedCount: 0,
        validityType: promoForm.validityType || 'UNTIL_DATE',
        validityDate: promoForm.validityDate,
        expiresAt: expiresAt,
        totalDestinatarios: Math.max(clientsWithStoreCard.length, clients.length),
        targetAllClients: true,
        targetAudience: 'ALL',
        lastPushTrigger: Date.now(),
        status: 'ACTIVA',
        createdAt: new Date().toISOString(),
        timestamp: Date.now()
      };

      // 1. Guardar en Firestore `store_promotions` para consulta y transacciones atómicas de los clientes
      if (db) {
        await setDoc(doc(db, 'store_promotions', promoId), promoData);
      }

      // 2. Guardar en RTDB -> dispara automáticamente la Cloud Function onTiendaPromocionPush
      const rtdbRef = dbRef(rtdb, `tiendas_promociones/${currentStoreObj.id}/${promoId}`);
      await dbSet(rtdbRef, promoData);

      onNotify(`🎉 ¡Cupón de Promoción publicado! Notificación push enviada a todos los clientes registrados.`, 'success');
      setPromoForm({
        title: '',
        message: '',
        imageUrl: '',
        badgeType: 'PROMO',
        isUnlimited: false,
        totalStock: 20,
        validityType: 'UNTIL_DATE',
        validityDate: new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10),
      });
    } catch (err) {
      console.error('Error publicando promoción:', err);
      onNotify('Error al publicar la promoción: ' + (err?.code || err?.message || 'Revisa tu conexión.'), 'error');
    } finally {
      setIsSendingPromo(false);
    }
  };

  // Helper strictly scoped to match store
  const isMatchStore = (rStoreId, currentStoreId, rStoreName, currentStoreName) => {
    if (!currentStoreId) return false;
    const curId = String(currentStoreId).trim().toLowerCase();
    const curName = currentStoreName ? String(currentStoreName).trim().toLowerCase() : '';

    const sId = rStoreId ? String(rStoreId).trim().toLowerCase() : '';
    const sName = rStoreName ? String(rStoreName).trim().toLowerCase() : '';

    // No permitir comodines ni compras de otras tiendas
    if (sId === 'all' || sName === 'all' || sName === 'todas las tiendas') {
      return false;
    }

    // Descartar cupones de pruebas antiguas de "SMART" si el comercio actual no se llama así
    if (curName && !curName.includes('smart') && sName.includes('smart')) {
      return false;
    }

    // Prioridad 1: Coincidencia exacta por storeId (aunque el comercio haya cambiado de nombre o la tarjeta tenga un alias)
    if (sId && curId) {
      if (sId === curId) return true;
      if (sId.includes('-') && sId.split('-')[1] === curId) return true;
      if (curId.includes('-') && curId.split('-')[1] === sId) return true;
      // Si ambos tienen IDs explícitos y NO coinciden, no pertenecen a la misma tienda
      return false;
    }

    // Prioridad 2: Respaldo por nombre solo cuando no hay storeId en el registro
    if (sName && curName) {
      return sName === curName || sName.includes(curName) || curName.includes(sName);
    }

    return false;
  };

  // Obtener la tarjeta de fidelización del cliente para esta tienda (prioriza la que tenga mayor progreso si hubo duplicados)
  const getClientStoreCard = (clientObj) => {
    if (!clientObj || !Array.isArray(clientObj.loyaltyCards)) return null;
    const matches = clientObj.loyaltyCards.filter(c =>
      isMatchStore(c.storeId, safeStore.id, c.storeName, safeStore.name)
    );
    if (matches.length === 0) return null;
    if (matches.length === 1) return matches[0];
    return [...matches].sort((a, b) => (Number(b.currentStamps) || 0) - (Number(a.currentStamps) || 0))[0];
  };

  // Mantener identifiedClient y scannedClientForStamp sincronizados cuando Firestore actualiza clients
  useEffect(() => {
    if (identifiedClient?.id && Array.isArray(clients)) {
      const latest = clients.find(c => c.id === identifiedClient.id);
      if (latest && JSON.stringify(latest.loyaltyCards || []) !== JSON.stringify(identifiedClient.loyaltyCards || [])) {
        setIdentifiedClient(latest);
      }
    }
    if (scannedClientForStamp?.id && Array.isArray(clients)) {
      const latestScanned = clients.find(c => c.id === scannedClientForStamp.id);
      if (latestScanned && JSON.stringify(latestScanned.loyaltyCards || []) !== JSON.stringify(scannedClientForStamp.loyaltyCards || [])) {
        setScannedClientForStamp(latestScanned);
      }
    }
  }, [clients]);

  // Calculate purchases and previous clients for this store
  const storePurchases = purchases.filter(
    p => isMatchStore(p.storeId, safeStore.id, p.storeName, safeStore.name) && p.status === 'VALIDADA'
  );
  const clientPurchasesCountMap = storePurchases.reduce((acc, p) => {
    acc[p.clientId] = (acc[p.clientId] || 0) + 1;
    return acc;
  }, {});

  const previousStoreClients = clients.filter(c => {
    const hasPurchase = (clientPurchasesCountMap[c.id] || 0) > 0;
    const hasBalance = (c.storeBalances && (c.storeBalances[safeStore.id] || 0) > 0);
    const hasCardWithStamps = (c.loyaltyCards || []).some(
      card => isMatchStore(card.storeId, safeStore.id, card.storeName, safeStore.name) && (Number(card.currentStamps) || 0) > 0
    );
    return hasPurchase || hasBalance || hasCardWithStamps;
  });

  const pendingRedemptionsForStore = redemptions.filter(r => {
    if (!isMatchStore(r.storeId, safeStore.id, r.storeName, safeStore.name)) return false;
    // Excluir cupones promocionales y de bienvenida: el cliente los toma en su app y se aplican en venta rápida sin generar alerta de aprobación de sellos
    if (r.type === 'PROMO_COUPON' || r.type === 'DISCOUNT_COUPON' || r.isWelcomeCoupon === true || r.isPromotionalCoupon === true) {
      return false;
    }
    // Solo solicitudes en mostrador que requieren aprobación activa del cajero (solicitud de sello digital o canje de premio acumulado por sellos)
    return String(r.status || '').trim().toUpperCase() === 'PENDIENTE';
  });

  // Historial auditado de sellos y canjes aprobados del cliente identificado en este comercio aliado
  const clientStoreStampHistory = useMemo(() => {
    if (!identifiedClient) return [];

    const events = [];

    // 1. Redemptions (solicitudes de sello y canjes de premios por mostrador/QR)
    (redemptions || []).forEach(r => {
      if (!isMatchStore(r.storeId, safeStore.id, r.storeName, safeStore.name)) return;
      const isClient = r.clientId === identifiedClient.id ||
        (r.clientDocId && identifiedClient.docId && String(r.clientDocId).trim() === String(identifiedClient.docId).trim()) ||
        (r.clientDocId && identifiedClient.cedula && String(r.clientDocId).trim() === String(identifiedClient.cedula).trim());
      if (!isClient) return;
      if (r.status !== 'APROBADO' && r.status !== 'USADO') return;

      const isReward = r.type === 'STAMP_REWARD_CLAIM' || (r.rewardTitle && !r.rewardTitle.includes('+1 Sello') && r.type !== 'STAMP_REQUEST');
      events.push({
        id: `red-${r.id}`,
        type: isReward ? 'CANJE_PREMIO' : 'SELLO_ACREDITADO',
        title: isReward ? `🎁 Canje de Premio: ${r.rewardTitle}` : '⭐ Sello Digital Aprobado (+1)',
        reference: r.voucherCode || r.reference || `REC-${String(r.id || '').slice(-6)}`,
        date: r.approvedAt || r.date || r.createdAt || 'Registrado',
        authorizedBy: r.authorizedBy || safeStore.manager || 'Cajero en Turno',
        stampsDelta: isReward ? -(r.stampsDeducted || r.stampsCost || 0) : +1,
        stampsAfter: r.currentStampsAfter ?? null,
        notes: isReward ? 'Premio entregado en mostrador' : 'Aprobado por escaneo QR en mostrador'
      });
    });

    // 2. Movements (movimientos auditados de sellos)
    (movements || []).forEach(m => {
      if (!isMatchStore(m.storeId, safeStore.id, m.storeName, safeStore.name)) return;
      const isClient = m.clientId === identifiedClient.id ||
        (m.clientDocId && identifiedClient.docId && String(m.clientDocId).trim() === String(identifiedClient.docId).trim()) ||
        (m.clientDocId && identifiedClient.cedula && String(m.clientDocId).trim() === String(identifiedClient.cedula).trim());
      if (!isClient) return;

      const alreadyAdded = events.some(e => e.reference && m.reference && e.reference === m.reference);
      if (alreadyAdded) return;

      if (m.type === 'SELLO_ACREDITADO') {
        events.push({
          id: `mov-${m.id}`,
          type: 'SELLO_ACREDITADO',
          title: '⭐ Sello Digital Acreditado (+1)',
          reference: m.reference || m.id,
          date: m.date || 'Registrado',
          authorizedBy: m.authorizedBy || safeStore.manager || 'Cajero en Turno',
          stampsDelta: +1,
          stampsAfter: m.balanceAfter ?? null,
          notes: m.notes || 'Sello acreditado en este local'
        });
      } else if (m.type === 'CANJE_SELLO' || m.type === 'CANJE_PREMIO_SELLO') {
        events.push({
          id: `mov-${m.id}`,
          type: 'CANJE_PREMIO',
          title: '🎁 Canje de Premio Entregado',
          reference: m.reference || m.id,
          date: m.date || 'Registrado',
          authorizedBy: m.authorizedBy || safeStore.manager || 'Cajero en Turno',
          stampsDelta: m.stamps || 0,
          stampsAfter: m.balanceAfter ?? null,
          notes: m.notes || 'Premio canjeado en este local'
        });
      }
    });

    // 3. Compras registradas en este local que acreditaron sellos
    (purchases || []).forEach(p => {
      if (!isMatchStore(p.storeId, safeStore.id, p.storeName, safeStore.name)) return;
      const isClient = p.clientId === identifiedClient.id ||
        (p.clientDocId && identifiedClient.docId && String(p.clientDocId).trim() === String(identifiedClient.docId).trim()) ||
        (p.clientDocId && identifiedClient.cedula && String(p.clientDocId).trim() === String(identifiedClient.cedula).trim());
      if (!isClient) return;
      if (p.status === 'ANULADA') return;

      const alreadyAdded = events.some(e => e.reference && p.reference && e.reference === p.reference);
      if (alreadyAdded) return;

      events.push({
        id: `pur-${p.id}`,
        type: 'SELLO_ACREDITADO',
        title: '⭐ Sello Acreditado por Venta',
        reference: p.reference || p.id,
        date: p.date || 'Registrado',
        authorizedBy: p.cashier || safeStore.manager || 'Caja Mostrador',
        stampsDelta: +1,
        stampsAfter: null,
        notes: `Factura ${p.reference} por US$${Number(p.netAmountUsd || p.amountUsd || 0).toFixed(2)}`
      });
    });

    // Ordenar descendente por fecha
    return events.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }, [identifiedClient, redemptions, movements, purchases, safeStore.id, safeStore.name]);

  // Play gentle audio chime via Web Audio API when a new redemption request arrives
  const playChime = () => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15); // A5
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.5);
    } catch (e) { }
  };

  // Real-time alert on new incoming counter QR redemptions
  const prevCountRef = useRef(pendingRedemptionsForStore.length);
  useEffect(() => {
    if (pendingRedemptionsForStore.length > prevCountRef.current) {
      playChime();
      const latest = pendingRedemptionsForStore[0];
      const isRewardClaim = latest.type === 'STAMP_REWARD_CLAIM' ||
        latest.isRewardClaim === true ||
        latest.claimType === 'REWARD' ||
        (Boolean(latest.rewardTitle) && !latest.rewardTitle.includes('+1 Sello') && latest.isStampRequest !== true && latest.type !== 'STAMP_REQUEST');
      const isStamp = !isRewardClaim && (latest.type === 'STAMP_REQUEST' || latest.isStampRequest === true || latest.rewardTitle?.includes('+1 Sello'));
      if (isRewardClaim) {
        onNotify(`🎁 ¡Solicitud de CANJE DE PREMIO de "${latest.clientName}" recibida en mostrador! Reclama: ${latest.rewardTitle}`, 'success');
      } else {
        onNotify(`🔔 ¡Nueva solicitud de ${isStamp ? 'Sello Digital (+1)' : 'canje QR'} de "${latest.clientName}" recibida en mostrador!`, 'info');
      }
      if (isMobilePosMode) {
        setMobilePosTab('REQUESTS');
      }
    }
    prevCountRef.current = pendingRedemptionsForStore.length;
  }, [pendingRedemptionsForStore.length, isMobilePosMode]);

  // Approve stamp request (+1 Sello) from customer QR scan
  const handleApproveStampRequest = async (req) => {
    if (isSubscriptionBlocked) {
      if (onNotify) onNotify('⚠️ Debes adquirir una membresía de fidely PRO para poder aprobar y otorgar sellos a tus clientes.', 'warning');
      setActiveTab('MEMBERSHIP');
      return;
    }
    const targetClient = clients.find(c =>
      c.id === req.clientId ||
      (c.cedula && req.clientDocId && String(c.cedula).trim() === String(req.clientDocId).trim()) ||
      (c.id && req.clientDocId && String(c.id).trim() === String(req.clientDocId).trim())
    );

    if (!targetClient) {
      onNotify('Cliente no encontrado en el sistema.', 'error');
      return;
    }

    const currentDate = new Date().toISOString();
    const currentDateFormatted = currentDate.replace('T', ' ').slice(0, 16);

    const clientCards = targetClient.loyaltyCards || [];
    const existingCard = clientCards.find(c => isMatchStore(c.storeId, safeStore.id, c.storeName, safeStore.name));
    let updatedLoyaltyCards = [...clientCards];
    let newStampsCount = 1;
    let targetStamps = Number(safeStore.stampsTarget || 6);

    const storeRewards = (safeStore.stampRewards && safeStore.stampRewards.length > 0)
      ? safeStore.stampRewards
      : [{ id: 'def_rew', stamps: targetStamps, title: safeStore.rewardTitle || 'Premio de Fidelidad', icon: '🎁' }];
    const maxStamps = Math.max(...storeRewards.map(r => Number(r.stamps) || 6), targetStamps);

    if (!existingCard) {
      newStampsCount = Math.min(maxStamps, WELCOME_GIFT_STAMPS + 1);
      const newCard = {
        id: `CARD-${safeStore.id}-${(targetClient.id || 'CLI').replace(/[^a-zA-Z0-9]/g, '').slice(-4)}`,
        storeId: safeStore.id,
        storeName: safeStore.name,
        storeCategory: safeStore.category || 'Comercio Aliado',
        cardColor: safeStore.cardColor || safeStore.design?.cardColor || '#70092B',
        cardGradient: safeStore.cardGradient || safeStore.design?.cardGradient || '#70092B',
        logo: safeStore.logo || null,
        stampIcon: safeStore.stampIcon || safeStore.design?.stampIcon || 'star',
        stampsTarget: Math.min(MAX_STAMPS_PER_CARD, maxStamps),
        currentStamps: newStampsCount,
        stampRewards: storeRewards,
        rewardTitle: safeStore.rewardTitle || safeStore.currentReward || 'Premio de Fidelidad en Tienda',
        stampCondition: safeStore.stampCondition || '1 sello por cada compra elegible',
        status: 'ACTIVA',
        createdAt: currentDate,
        lastStampAt: currentDate
      };
      updatedLoyaltyCards.push(newCard);
    } else {
      const baseStamps = !(Number(existingCard.completedCycles || 0) > 0)
        ? Math.max(Number(existingCard.currentStamps) || 0, WELCOME_GIFT_STAMPS)
        : (Number(existingCard.currentStamps) || 0);
      newStampsCount = baseStamps + 1;
      targetStamps = existingCard.stampsTarget || maxStamps;
      updatedLoyaltyCards = updatedLoyaltyCards.map(c =>
        (c.storeId === existingCard.storeId || isMatchStore(c.storeId, safeStore.id, c.storeName, safeStore.name))
          ? {
            ...c,
            currentStamps: newStampsCount,
            stampsTarget: maxStamps,
            stampRewards: storeRewards,
            rewardTitle: safeStore.rewardTitle || c.rewardTitle,
            lastStampAt: currentDate
          }
          : c
      );
    }

    const updatedClientDoc = { ...targetClient, loyaltyCards: updatedLoyaltyCards };
    const updatedClients = clients.map(c =>
      c.id === targetClient.id
        ? updatedClientDoc
        : c
    );
    setClients(updatedClients);

    // Si este cliente vino referido y aún no se ha premiado al referidor en esta tienda, acreditar +1 sello
    processReferralStampBonus({
      referredClient: updatedClientDoc,
      store: safeStore,
      clients: updatedClients,
      setClients,
      setRedemptions,
      onNotify
    });

    if (identifiedClient && identifiedClient.id === targetClient.id) {
      setIdentifiedClient({ ...identifiedClient, loyaltyCards: updatedLoyaltyCards });
    }

    const approvedRequest = {
      ...req,
      status: 'APROBADO',
      approvedAt: currentDateFormatted,
      authorizedBy: safeStore.manager || 'Cajero en Turno',
      currentStampsAfter: newStampsCount,
      auditVerified: true
    };

    const updatedRedemptions = redemptions.map(r =>
      r.id === req.id ? approvedRequest : r
    );
    setRedemptions(updatedRedemptions);

    const newMovement = {
      id: `MOV-STAMP-${Date.now().toString().slice(-4)}`,
      clientId: targetClient.id,
      clientName: targetClient.name,
      type: 'SELLO_ACREDITADO',
      points: 0,
      stamps: 1,
      balanceAfter: newStampsCount,
      reference: req.voucherCode || `REQ-${req.id}`,
      storeId: safeStore.id,
      storeName: safeStore.name,
      authorizedBy: safeStore.manager || 'Cajero en Turno',
      date: currentDateFormatted,
      notes: `Sello digital acreditado por escaneo QR en mostrador (+1 Sello. Total acumulado: ${newStampsCount}/${maxStamps})`
    };
    if (setMovements) {
      setMovements(prev => [newMovement, ...prev]);
    }

    // Ejecutar acreditación segura en Cloud Function primero
    const cfStampRes = await callFidelyApproveStamp({
      storeId: safeStore.id,
      clientId: targetClient.id,
      redemptionId: req.id,
      stampsToAdd: 1,
      notes: `Sello digital acreditado por escaneo QR en mostrador (+1 Sello. Total acumulado: ${newStampsCount}/${maxStamps})`
    });

    // Persistir localmente / fallback solo si la Cloud Function no aplicó (ej. sesión sin Firebase Auth)
    if (!cfStampRes?.success) {
      try {
        saveClient(updatedClientDoc);
        saveRedemption(approvedRequest);
        saveMovement(newMovement);
      } catch (e) {
        console.warn('[POS] Error guardando aprobación de sello en Firestore:', e);
      }
    }

    setSelectedPendingRedemption(null);
    setShowRejectForm(false);
    playChime();
    onNotify(`¡✓ Sello Digital Aprobado para ${targetClient.name}! Ahora tiene ${newStampsCount} de ${maxStamps} sellos en ${safeStore.name}.`, 'success');
  };

  const handleRejectStampRequest = async (req, reason = 'No se validó la visita en mostrador') => {
    const currentDateFormatted = new Date().toISOString().replace('T', ' ').slice(0, 16);
    const rejectedReq = {
      ...req,
      status: 'RECHAZADO',
      rejectionReason: reason,
      rejectedAt: currentDateFormatted,
      authorizedBy: safeStore.manager || 'Cajero en Turno',
      auditVerified: true
    };
    const updatedRedemptions = redemptions.map(r =>
      r.id === req.id ? rejectedReq : r
    );
    setRedemptions(updatedRedemptions);
    try {
      await saveRedemption(rejectedReq);
    } catch (e) { }
    setSelectedPendingRedemption(null);
    setShowRejectForm(false);
    onNotify(`Solicitud de sello de ${req.clientName || 'cliente'} rechazada.`, 'warning');
  };

  // Registrar comisión por tarjeta llena / canje completado (modelo 100% por resultados)
  const recordRedemptionCommission = async ({ targetClient, stampsCost, rewardTitle }) => {
    try {
      const storeRef = currentStoreObj || safeStore;
      if (!storeRef?.id) return;

      const clientStorePurchases = (purchases || []).filter(
        p => p.clientId === targetClient?.id &&
          isMatchStore(p.storeId, storeRef.id, p.storeName, storeRef.name) &&
          p.status === 'VALIDADA'
      );

      const { accumulatedSpendUsd, commissionPercent, commissionUsd } = calculateRedemptionCommission({
        store: storeRef,
        stampsCount: stampsCost,
        config,
        clientPurchases: clientStorePurchases
      });

      const prevOwed = parseFloat(storeRef.commissionOwedUsd || 0) || 0;
      const nextOwed = parseFloat((prevOwed + commissionUsd).toFixed(2));
      const prevSales = parseFloat(storeRef.totalSalesGeneratedUsd || 0) || 0;
      const nextSales = parseFloat((prevSales + accumulatedSpendUsd).toFixed(2));
      const nextCount = (parseInt(storeRef.completedCardsCount || 0, 10) || 0) + 1;
      const creditLimit = config?.commissionCreditLimitUsd !== undefined
        ? Math.max(0, parseFloat(config.commissionCreditLimitUsd) || 0)
        : 15.0;

      const entry = {
        id: `COM-${Date.now().toString().slice(-6)}`,
        date: new Date().toISOString(),
        clientId: targetClient?.id || '',
        clientName: targetClient?.name || 'Cliente',
        rewardTitle: rewardTitle || 'Premio de Fidelidad',
        stampsCount: stampsCost,
        accumulatedSpendUsd,
        commissionPercent,
        commissionUsd
      };

      const updatedStoreObj = {
        ...storeRef,
        commissionOwedUsd: nextOwed,
        totalSalesGeneratedUsd: nextSales,
        completedCardsCount: nextCount,
        commissionBlocked: !storeRef.subscriptionExempt && creditLimit > 0 && nextOwed >= creditLimit,
        commissionHistory: [entry, ...(Array.isArray(storeRef.commissionHistory) ? storeRef.commissionHistory : [])].slice(0, 50)
      };

      await saveStore(updatedStoreObj);
      if (setStores) {
        setStores(prev => prev.map(s => s.id === updatedStoreObj.id ? updatedStoreObj : s));
      }
    } catch (err) {
      console.warn('[POS] Error registrando comisión de canje:', err);
    }
  };

  // Approve stamp reward claim (Entrega de Premio en mostrador)
  const handleApproveStampRewardClaim = async (req) => {
    if (isSubscriptionBlocked) {
      if (onNotify) onNotify('⚠️ Debes adquirir una membresía de fidely PRO para poder canjear y entregar premios en mostrador.', 'warning');
      setActiveTab('MEMBERSHIP');
      return;
    }
    const targetClient = clients.find(c =>
      c.id === req.clientId ||
      (c.cedula && req.clientDocId && String(c.cedula).trim() === String(req.clientDocId).trim()) ||
      (c.id && req.clientDocId && String(c.id).trim() === String(req.clientDocId).trim())
    );

    if (!targetClient) {
      onNotify('Cliente no encontrado en el sistema.', 'error');
      return;
    }

    const currentDate = new Date().toISOString();
    const currentDateFormatted = currentDate.replace('T', ' ').slice(0, 16);

    const clientCards = targetClient.loyaltyCards || [];
    const existingCard = clientCards.find(c => isMatchStore(c.storeId, safeStore.id, c.storeName, safeStore.name));

    const cost = Number(req.stampsCost || safeStore.stampsTarget || 6);
    const current = existingCard ? Number(existingCard.currentStamps || 0) : Number(req.currentStamps || 0);

    // Validación estricta en mostrador: No se puede aprobar la entrega si no cuenta con los sellos requeridos
    if (current <= 0 || cost <= 0 || current < cost) {
      onNotify(`⚠️ Sellos insuficientes: ${targetClient.name} tiene ${current} de ${cost} sellos requeridos. No se puede validar la entrega del premio.`, 'error');
      return;
    }

    // Ejecutar canje y comisión de forma atómica en Cloud Function
    const cfRedeemRes = await callFidelyCompleteRedemption({
      storeId: safeStore.id,
      clientId: targetClient.id,
      redemptionId: req.id,
      rewardTitle: req.rewardTitle || 'Premio de Fidelidad',
      stampsCost: cost
    });

    const remainingStamps = Math.max(0, current - cost);
    const targetStamps = existingCard?.stampsTarget || Number(safeStore.stampsTarget || 6);

    const updatedLoyaltyCards = clientCards.map(c => {
      if (existingCard && (c.storeId === existingCard.storeId || isMatchStore(c.storeId, safeStore.id, c.storeName, safeStore.name))) {
        return {
          ...c,
          currentStamps: remainingStamps,
          lastRewardClaimed: req.rewardTitle,
          lastRewardClaimedAt: currentDate,
          completedCycles: (c.completedCycles || 0) + 1
        };
      }
      return c;
    });

    const updatedClient = {
      ...targetClient,
      loyaltyCards: updatedLoyaltyCards
    };

    if (!cfRedeemRes?.success) {
      try {
        await saveClient(updatedClient);
      } catch (e) {
        console.warn('[POS] Error guardando cliente tras canje:', e);
      }
    }

    if (setClients) {
      setClients(prev => prev.map(c => c.id === targetClient.id ? updatedClient : c));
    }

    if (identifiedClient && identifiedClient.id === targetClient.id) {
      setIdentifiedClient(updatedClient);
    }

    const approvedRewardDoc = {
      ...req,
      status: 'APROBADO',
      approvedAt: currentDateFormatted,
      authorizedBy: safeStore.manager || 'Cajero en Turno',
      stampsDeducted: cost,
      currentStampsAfter: remainingStamps,
      auditVerified: true
    };

    const updatedRedemptions = redemptions.map(r =>
      r.id === req.id ? approvedRewardDoc : r
    );
    setRedemptions(updatedRedemptions);

    // Registrar comisión por tarjeta llena / canje en el estado de cuenta de la tienda (fallback si CF no aplicó)
    if (!cfRedeemRes?.success) {
      recordRedemptionCommission({
        targetClient,
        stampsCost: cost,
        rewardTitle: req.rewardTitle
      });
    }

    const newMovement = {
      id: `MOV-PREMIO-${Date.now().toString().slice(-4)}`,
      clientId: targetClient.id,
      clientName: targetClient.name,
      type: 'CANJE_PREMIO_SELLO',
      points: 0,
      stamps: -cost,
      balanceAfter: remainingStamps,
      reference: req.voucherCode || `CANJE-${req.id}`,
      storeId: safeStore.id,
      storeName: safeStore.name,
      authorizedBy: safeStore.manager || 'Cajero en Turno',
      date: currentDateFormatted,
      notes: `🎁 Premio Entregado en Mostrador: "${req.rewardTitle}" (${cost} sellos canjeados. Saldo restante: ${remainingStamps}/${targetStamps})`
    };
    if (setMovements) {
      setMovements(prev => [newMovement, ...prev]);
    }

    if (!cfRedeemRes?.success) {
      try {
        await saveRedemption(approvedRewardDoc);
        await saveMovement(newMovement);
      } catch (e) {
        console.warn('[POS] Error guardando canje en Firestore:', e);
      }
    }

    setSelectedPendingRedemption(null);
    setShowRejectForm(false);
    playChime();
    onNotify(`🎁 ¡Premio Entregado! "${req.rewardTitle}" validado con éxito para ${targetClient.name}. Se descontaron ${cost} sellos. Restan: ${remainingStamps}.`, 'success');
  };

  const handleRejectStampRewardClaim = async (req, reason = 'No se validó la entrega en mostrador') => {
    const currentDateFormatted = new Date().toISOString().replace('T', ' ').slice(0, 16);
    const rejectedDoc = {
      ...req,
      status: 'RECHAZADO',
      rejectionReason: reason,
      rejectedAt: currentDateFormatted,
      authorizedBy: safeStore.manager || 'Cajero en Turno',
      auditVerified: true
    };
    const updatedRedemptions = redemptions.map(r =>
      r.id === req.id ? rejectedDoc : r
    );
    setRedemptions(updatedRedemptions);
    try {
      await saveRedemption(rejectedDoc);
    } catch (e) { }
    setSelectedPendingRedemption(null);
    setShowRejectForm(false);
    onNotify(`Canje de premio de ${req.clientName || 'cliente'} rechazado.`, 'warning');
  };

  // Approve pending redemption after cashier audit
  const handleApprovePendingRedemption = (req) => {
    if (isSubscriptionBlocked) {
      if (onNotify) onNotify('⚠️ Debes adquirir una membresía de fidely PRO para procesar canjes de clientes en mostrador.', 'warning');
      setActiveTab('MEMBERSHIP');
      return;
    }
    const targetClient = clients.find(c => c.id === req.clientId);
    if (!targetClient) {
      onNotify('Cliente no encontrado en el sistema.', 'error');
      return;
    }
    const storePts = Math.max(
      (targetClient.storeBalances && targetClient.storeBalances[selectedStore.id]) || 0,
      (targetClient.storeBalances && targetClient.storeBalances['ALL']) || 0,
      targetClient.pointsBalance || 0,
      req.pointsCost || 0
    );
    if (storePts < req.pointsCost) {
      onNotify(`El cliente tiene ${storePts} pts en ${selectedStore.name}, requiere ${req.pointsCost} pts para este canje.`, 'error');
      return;
    }

    const newStorePts = Math.max(0, storePts - req.pointsCost);
    const newStoreBalances = {
      ...(targetClient.storeBalances || {}),
      [selectedStore.id]: newStorePts
    };
    if (newStoreBalances['ALL']) {
      newStoreBalances['ALL'] = Math.max(0, newStoreBalances['ALL'] - req.pointsCost);
    }
    const newGlobalBalance = Math.max(0, (targetClient.pointsBalance || 0) - req.pointsCost);
    const currentDate = new Date().toISOString().replace('T', ' ').slice(0, 16);

    const updatedClients = clients.map(c =>
      c.id === targetClient.id
        ? { ...c, pointsBalance: newGlobalBalance, storeBalances: newStoreBalances }
        : c
    );
    setClients(updatedClients);

    // Si este cliente vino referido y aún no se ha premiado al referidor en esta tienda, acreditar +1 sello
    processReferralStampBonus({
      referredClient: updatedClientDoc,
      store: safeStore,
      clients: updatedClients,
      setClients,
      setRedemptions,
      onNotify
    });
    const freshClient = updatedClients.find(c => c.id === targetClient.id);
    setIdentifiedClient(freshClient);

    // Save approved credit to be applied directly to current sale
    setApprovedQrCredit({
      reqId: req.id,
      clientId: targetClient.id,
      clientName: targetClient.name,
      pointsCost: req.pointsCost,
      nominalValueUsd: req.nominalValueUsd || (req.pointsCost * config.pointValueUsd)
    });
    setApplyLocalDiscountUsd(0);
    setActiveTab('REGISTER_SALE');

    const newMovement = {
      id: `MOV-${Date.now().toString().slice(-4)}`,
      clientId: targetClient.id,
      type: 'CANJE_SALDO',
      points: -req.pointsCost,
      balanceAfter: newGlobalBalance,
      reference: req.voucherCode || `CANJE-${req.id}`,
      storeId: selectedStore.id,
      storeName: selectedStore.name,
      authorizedBy: selectedStore.manager || 'Cajero en Turno',
      date: currentDate,
      notes: `Canje de saldo en mostrador: ${req.rewardTitle} (-${req.pointsCost} pts = US$${req.nominalValueUsd?.toFixed(2)} de saldo a favor en ${selectedStore.name})`
    };
    setMovements([newMovement, ...movements]);

    const updatedRedemptions = redemptions.map(r =>
      r.id === req.id
        ? {
          ...r,
          status: 'APROBADO',
          dateUsed: currentDate,
          authorizedBy: selectedStore.manager || 'Cajero en Turno',
          auditVerified: true
        }
        : r
    );
    setRedemptions(updatedRedemptions);

    setSelectedPendingRedemption(null);
    setShowRejectForm(false);
    setRejectionReasonInput('');
    onNotify(`¡Saldo de Puntos aprobado! US$${req.nominalValueUsd?.toFixed(2)} de saldo preparados para la compra de ${targetClient.name}.`, 'success');
  };

  // Cancel approved QR credit and restore points if client changes mind before sale completes
  const handleCancelApprovedQrCredit = () => {
    if (!approvedQrCredit) return;
    const clientToRestore = clients.find(c => c.id === approvedQrCredit.clientId);
    if (clientToRestore) {
      const curPts = (clientToRestore.storeBalances && clientToRestore.storeBalances[selectedStore.id]) || 0;
      const restoredStoreBalances = {
        ...(clientToRestore.storeBalances || {}),
        [selectedStore.id]: curPts + approvedQrCredit.pointsCost
      };
      const restoredGlobalBalance = clientToRestore.pointsBalance + approvedQrCredit.pointsCost;
      const updatedClients = clients.map(c =>
        c.id === clientToRestore.id
          ? { ...c, pointsBalance: restoredGlobalBalance, storeBalances: restoredStoreBalances }
          : c
      );
      setClients(updatedClients);

    // Si este cliente vino referido y aún no se ha premiado al referidor en esta tienda, acreditar +1 sello
    processReferralStampBonus({
      referredClient: updatedClientDoc,
      store: safeStore,
      clients: updatedClients,
      setClients,
      setRedemptions,
      onNotify
    });
      setIdentifiedClient(updatedClients.find(c => c.id === clientToRestore.id));
    }
    const updatedRedemptions = redemptions.map(r =>
      r.id === approvedQrCredit.reqId ? { ...r, status: 'RECHAZADO', rejectionReason: 'Cancelado en caja por el cajero' } : r
    );
    setRedemptions(updatedRedemptions);
    setApprovedQrCredit(null);
    onNotify('Saldo pre-aprobado cancelado y puntos restaurados al cliente.', 'info');
  };

  // Reject pending redemption
  const handleRejectPendingRedemption = (req) => {
    const reason = rejectionReasonInput.trim() || 'Verificación de compras o puntos no conforme en caja';
    const currentDate = new Date().toISOString().replace('T', ' ').slice(0, 16);
    const updatedRedemptions = redemptions.map(r =>
      r.id === req.id
        ? {
          ...r,
          status: 'RECHAZADO',
          rejectionReason: reason,
          dateUsed: currentDate,
          authorizedBy: selectedStore.manager || 'Cajero en Turno'
        }
        : r
    );
    setRedemptions(updatedRedemptions);
    setSelectedPendingRedemption(null);
    setShowRejectForm(false);
    setRejectionReasonInput('');
    onNotify(`Solicitud de canje rechazada: ${reason}`, 'info');
  };

  // Filter clients with robust query matching (including email, doc, phone, name and qr)
  const cleanSearch = searchQuery.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const filteredClients = searchQuery.trim() === '' ? [] : clients.filter(c => {
    const cleanDoc = (c.docId || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const cleanPhone = (c.phone || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const cleanName = (c.name || '').toLowerCase();
    const cleanEmail = (c.email || '').toLowerCase();
    const query = searchQuery.trim().toLowerCase();
    return cleanDoc.includes(cleanSearch) ||
      cleanPhone.includes(cleanSearch) ||
      cleanName.includes(query) ||
      cleanEmail.includes(query) ||
      (c.qrCode && c.qrCode.toLowerCase().includes(query)) ||
      c.id.toLowerCase().includes(cleanSearch);
  });

  // Direct apply previous coupon helper from past accumulated points
  const handleDirectApplyPreviousCoupon = (couponAmountUsd) => {
    if (!identifiedClient) return;
    const maxDiscount = Math.min(amountUsd > 0 ? amountUsd : 9999, storeAvailableDiscountUsd);
    const chosenDiscount = Math.min(couponAmountUsd, maxDiscount);
    if (chosenDiscount <= 0) return;
    const pointsCost = Math.round(chosenDiscount / config.pointValueUsd);

    const currentStorePts = (identifiedClient.storeBalances && identifiedClient.storeBalances[safeStore.id]) || 0;
    if (currentStorePts < pointsCost) {
      onNotify(`El cliente tiene ${currentStorePts} pts acumulados en este local, requiere ${pointsCost} pts para este cupón`, 'error');
      return;
    }

    const newStorePts = currentStorePts - pointsCost;
    const newGlobalBalance = Math.max(0, identifiedClient.pointsBalance - pointsCost);
    const updatedClients = clients.map(c =>
      c.id === identifiedClient.id
        ? {
          ...c,
          pointsBalance: newGlobalBalance,
          storeBalances: { ...(c.storeBalances || {}), [safeStore.id]: newStorePts }
        }
        : c
    );
    setClients(updatedClients);

    // Si este cliente vino referido y aún no se ha premiado al referidor en esta tienda, acreditar +1 sello
    processReferralStampBonus({
      referredClient: updatedClientDoc,
      store: safeStore,
      clients: updatedClients,
      setClients,
      setRedemptions,
      onNotify
    });
    const freshClient = updatedClients.find(c => c.id === identifiedClient.id);
    setIdentifiedClient(freshClient);

    setApprovedQrCredit({
      reqId: `DIR-${Date.now().toString().slice(-4)}`,
      clientId: identifiedClient.id,
      clientName: identifiedClient.name,
      pointsCost,
      nominalValueUsd: chosenDiscount
    });
    setWantsApplyCoupon(false);
    onNotify(`¡Cupón de US$${chosenDiscount.toFixed(2)} aplicado! (-${pointsCost} pts de su saldo anterior debitados)`, 'success');
  };

  // Scan customer QR card from POS camera
  const handlePosClientQrScan = (decodedText) => {
    if (!decodedText) return;
    const clean = String(decodedText).trim();
    const matched = clients.find(c =>
      c.qrCode?.toLowerCase() === clean.toLowerCase() ||
      c.docId?.toLowerCase().replace(/[^a-z0-9]/g, '') === clean.toLowerCase().replace(/[^a-z0-9]/g, '') ||
      c.id.toLowerCase() === clean.toLowerCase() ||
      (clean.includes('FIDELY-') && c.qrCode?.toLowerCase().includes(clean.toLowerCase()))
    );
    if (matched) {
      setShowPosCameraScanner(false);
      const existingCard = getClientStoreCard(matched);
      if (isMobilePosMode) {
        // En el panel móvil: ir directo a aprobar el sello al cliente escaneado, sin llevarlo a procesar compra
        setScannedClientForStamp(matched);
        onNotify(`¡Socio(a) ${matched.name} identificado(a)! Confirma para aprobar su sello.`, 'success');
      } else {
        setIdentifiedClient(matched);
        if (existingCard) {
          onNotify(`¡Socio(a) ${matched.name} identificado(a)! Tarjeta de fidelización activa (${existingCard.currentStamps || 0}/${existingCard.stampsTarget || safeStore.stampsTarget || 6} sellos).`, 'success');
        } else {
          onNotify(`¡Socio(a) ${matched.name} identificado(a)! Al procesar su compra se creará su Tarjeta de Fidelización de ${safeStore.name} con su 1er sello.`, 'info');
        }
      }
    } else {
      onNotify(`Código QR no coincide con ningún cliente registrado (${clean})`, 'warning');
    }
  };

  // Aprobación directa de +1 Sello tras escanear el QR del cliente desde el panel móvil
  const handleDirectApproveStampForClient = async (targetClient) => {
    if (!targetClient) return;
    if (isSubscriptionBlocked) {
      if (onNotify) onNotify('⚠️ Debes adquirir una membresía de fidely PRO para poder aprobar y otorgar sellos a tus clientes.', 'warning');
      setScannedClientForStamp(null);
      setIsMobilePosMode(false);
      setActiveTab('MEMBERSHIP');
      return;
    }

    setIsApprovingDirectStamp(true);
    try {
      const currentDate = new Date().toISOString();
      const currentDateFormatted = currentDate.replace('T', ' ').slice(0, 16);

      const clientCards = targetClient.loyaltyCards || [];
      const existingCard = getClientStoreCard(targetClient);
      let updatedLoyaltyCards = [...clientCards];
      let newStampsCount = 1;
      let targetStamps = Number(safeStore.stampsTarget || 6);

      const storeRewards = (safeStore.stampRewards && safeStore.stampRewards.length > 0)
        ? safeStore.stampRewards
        : [{ id: 'def_rew', stamps: targetStamps, title: safeStore.rewardTitle || 'Premio de Fidelidad', icon: '🎁' }];
      const maxStamps = Math.max(...storeRewards.map(r => Number(r.stamps) || 6), targetStamps);

      if (!existingCard) {
        newStampsCount = Math.min(maxStamps, WELCOME_GIFT_STAMPS + 1);
        const newCard = {
          id: `CARD-${safeStore.id}-${(targetClient.id || 'CLI').replace(/[^a-zA-Z0-9]/g, '').slice(-4)}`,
          storeId: safeStore.id,
          storeName: safeStore.name,
          storeCategory: safeStore.category || 'Comercio Aliado',
          cardColor: safeStore.cardColor || safeStore.design?.cardColor || '#70092B',
          cardGradient: safeStore.cardGradient || safeStore.design?.cardGradient || '#70092B',
          logo: safeStore.logo || null,
          stampIcon: safeStore.stampIcon || safeStore.design?.stampIcon || 'star',
          stampsTarget: Math.min(MAX_STAMPS_PER_CARD, maxStamps),
          currentStamps: newStampsCount,
          stampRewards: storeRewards,
          rewardTitle: safeStore.rewardTitle || safeStore.currentReward || 'Premio de Fidelidad en Tienda',
          stampCondition: safeStore.stampCondition || '1 sello por cada compra elegible',
          status: 'ACTIVA',
          createdAt: currentDate,
          lastStampAt: currentDate
        };
        updatedLoyaltyCards.push(newCard);
      } else {
        const baseStamps = !(Number(existingCard.completedCycles || 0) > 0)
          ? Math.max(Number(existingCard.currentStamps) || 0, WELCOME_GIFT_STAMPS)
          : (Number(existingCard.currentStamps) || 0);
        newStampsCount = baseStamps + 1;
        targetStamps = existingCard.stampsTarget || maxStamps;
        updatedLoyaltyCards = updatedLoyaltyCards.map(c =>
          (c.id === existingCard.id || c.storeId === existingCard.storeId || isMatchStore(c.storeId, safeStore.id, c.storeName, safeStore.name))
            ? {
              ...c,
              storeId: safeStore.id,
              storeName: safeStore.name,
              currentStamps: newStampsCount,
              stampsTarget: maxStamps,
              stampRewards: storeRewards,
              rewardTitle: safeStore.rewardTitle || c.rewardTitle,
              lastStampAt: currentDate
            }
            : c
        );
      }

      const updatedClientDoc = { ...targetClient, loyaltyCards: updatedLoyaltyCards };
      await saveClient(updatedClientDoc);

      if (setClients) {
        setClients(prev => prev.map(c => c.id === targetClient.id ? updatedClientDoc : c));
      }
      if (identifiedClient && identifiedClient.id === targetClient.id) {
        setIdentifiedClient(updatedClientDoc);
      }

      const approvedRequest = {
        id: `STAMP-POS-${Date.now().toString().slice(-6)}`,
        type: 'STAMP_REQUEST',
        clientId: targetClient.id,
        clientName: targetClient.name,
        clientDocId: targetClient.docId || targetClient.cedula || '',
        storeId: safeStore.id,
        storeName: safeStore.name,
        rewardTitle: '+1 Sello de Fidelización (Escaneo QR en Caja)',
        stampsCost: 0,
        status: 'APROBADO',
        date: currentDateFormatted,
        approvedAt: currentDateFormatted,
        authorizedBy: safeStore.manager || 'Cajero en Turno',
        currentStampsAfter: newStampsCount,
        auditVerified: true
      };
      setRedemptions(prev => [approvedRequest, ...(prev || [])]);

      const newMovement = {
        id: `MOV-STAMP-${Date.now().toString().slice(-4)}`,
        clientId: targetClient.id,
        clientName: targetClient.name,
        type: 'ACREDITACION_SELLO',
        points: 0,
        balanceAfter: targetClient.pointsBalance || 0,
        reference: approvedRequest.id,
        storeId: safeStore.id,
        storeName: safeStore.name,
        authorizedBy: safeStore.manager || 'Cajero en Turno',
        date: currentDateFormatted,
        notes: `Aprobación directa por escaneo QR en mostrador: +1 Sello en ${safeStore.name} (${newStampsCount}/${maxStamps})`
      };
      setMovements(prev => [newMovement, ...(prev || [])]);

      onNotify(`✅ ¡Sello aprobado para ${targetClient.name}! Ahora tiene ${newStampsCount} de ${maxStamps} sellos.`, 'success');
      setScannedClientForStamp(null);
    } catch (err) {
      console.error('Error aprobando sello directo:', err);
      onNotify('Error al aprobar el sello. Intenta nuevamente.', 'error');
    } finally {
      setIsApprovingDirectStamp(false);
    }
  };

  // Canje en Caja de Premios del Catálogo de Sellos
  const handleRedeemStampRewardInPos = async (reward) => {
    if (!identifiedClient || !reward) return;
    const clientCards = identifiedClient.loyaltyCards || [];
    const existingCard = getClientStoreCard(identifiedClient);
    if (!existingCard) {
      onNotify('El socio no tiene tarjeta activa en esta tienda.', 'warning');
      return;
    }
    const currentStamps = Number(existingCard.currentStamps || 0);
    const cost = Number(reward.stamps || 0);
    if (currentStamps < cost) {
      onNotify(`Sellos insuficientes. Se requieren ${cost} sellos y el cliente tiene ${currentStamps}.`, 'warning');
      return;
    }

    const nextStamps = Math.max(0, currentStamps - cost);
    const updatedCards = clientCards.map(c =>
      (c.id === existingCard.id || c.storeId === existingCard.storeId || isMatchStore(c.storeId, safeStore.id, c.storeName, safeStore.name))
        ? {
          ...c,
          currentStamps: nextStamps,
          lastStampAt: new Date().toISOString()
        }
        : c
    );

    const updatedClient = {
      ...identifiedClient,
      loyaltyCards: updatedCards
    };

    // Actualizar en Cloud Firestore
    try {
      await saveClient(updatedClient);
    } catch (e) {
      console.warn('[POS] Error guardando canje de sellos en Firestore:', e);
    }

    // Actualizar en el estado React del POS
    setIdentifiedClient(updatedClient);
    if (setClients) {
      setClients(prev => prev.map(c => c.id === identifiedClient.id ? updatedClient : c));
    }

    // Registrar movimiento de auditoría
    const newMovement = {
      id: `MOV-SELLO-${Date.now().toString().slice(-4)}`,
      clientId: identifiedClient.id,
      clientName: identifiedClient.name,
      type: 'CANJE_SELLO',
      points: 0,
      balanceAfter: identifiedClient.pointsBalance,
      reference: `SELLO-${Date.now().toString().slice(-6)}`,
      storeId: safeStore.id,
      storeName: safeStore.name,
      authorizedBy: safeStore.manager || 'Cajero de Turno',
      date: new Date().toISOString().split('T')[0],
      notes: `Canje de Premio por Sellos: "${reward.title}" (-${cost} sellos). Saldo restante: ${nextStamps} sellos.`
    };

    if (setMovements) {
      setMovements(prev => [newMovement, ...prev]);
    }

    // Registrar comisión por tarjeta llena / canje en el estado de cuenta de la tienda
    recordRedemptionCommission({
      targetClient: identifiedClient,
      stampsCost: cost,
      rewardTitle: reward.title
    });

    onNotify(`🎉 ¡Premio "${reward.title}" canjeado para ${identifiedClient.name}! Se debitaron ${cost} sellos (${nextStamps} sellos restantes).`, 'success');
  };

  // Filter products for this store
  const storeProducts = (products || []).filter(
    p => p.storeId === safeStore.id || p.storeId === 'ALL' || !p.storeId
  );

  // Cart Totals and Tax Breakdown (Bimoneda)
  const isItemsMode = billingMode === 'ITEMS';
  // El precio de venta (PVP) registrado en cada producto ya incluye el IVA
  const cartGrossTotalUsd = isItemsMode
    ? cartItems.reduce((acc, it) => acc + ((parseFloat(it.priceUsd) || 0) * (parseInt(it.quantity) || 1)), 0)
    : 0;
  const cartExemptUsd = isItemsMode
    ? cartItems.filter(it => it.taxType === 'EXENTO_0').reduce((acc, it) => acc + ((parseFloat(it.priceUsd) || 0) * (parseInt(it.quantity) || 1)), 0)
    : 0;
  const cartTaxable16GrossUsd = isItemsMode
    ? cartItems.filter(it => it.taxType === 'GRAVABLE_16').reduce((acc, it) => acc + ((parseFloat(it.priceUsd) || 0) * (parseInt(it.quantity) || 1)), 0)
    : 0;
  // Base Imponible Gravada (desglosada dividiendo entre 1.16)
  const cartTaxable16BaseUsd = cartTaxable16GrossUsd > 0 ? (cartTaxable16GrossUsd / 1.16) : 0;
  // IVA determinado (16% reflejado en la compra, no sumado por encima)
  const cartTax16Usd = cartTaxable16GrossUsd - cartTaxable16BaseUsd;
  // Subtotal base neto sin IVA
  const cartSubtotalUsd = cartTaxable16BaseUsd + cartExemptUsd;

  // Compute sale amount and points
  const rawAmount = isItemsMode
    ? parseFloat(cartGrossTotalUsd.toFixed(2))
    : (parseFloat(amountInput) || 0);

  const amountUsd = isItemsMode
    ? rawAmount
    : (currency === 'USD' ? rawAmount : rawAmount / config.vesExchangeRate);

  const amountVes = isItemsMode
    ? parseFloat((amountUsd * config.vesExchangeRate).toFixed(2))
    : (currency === 'VES' ? rawAmount : rawAmount * config.vesExchangeRate);

  // Available points in this local specifically
  const storeAvailablePts = (identifiedClient?.storeBalances && identifiedClient.storeBalances[selectedStore.id]) || 0;
  const storeAvailableDiscountUsd = parseFloat((storeAvailablePts * config.pointValueUsd).toFixed(2));

  // Approved QR credit applied specifically for the currently identified client
  const activeQrCreditUsd = (approvedQrCredit && identifiedClient && approvedQrCredit.clientId === identifiedClient.id)
    ? approvedQrCredit.nominalValueUsd
    : 0;
  const activeQrCreditPts = (approvedQrCredit && identifiedClient && approvedQrCredit.clientId === identifiedClient.id)
    ? approvedQrCredit.pointsCost
    : 0;

  // Cupones promocionales o de bienvenida disponibles del cliente identificado en este comercio aliado
  const clientAvailableCoupons = useMemo(() => {
    if (!identifiedClient) return [];
    const cId = String(identifiedClient.id || '').trim();
    const cUid = String(identifiedClient.uid || '').trim();
    const rawDoc = String(identifiedClient.cedula || identifiedClient.docId || '').trim();
    const normDoc = rawDoc.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    const digitsDoc = rawDoc.replace(/\D/g, '');
    const cPhone = String(identifiedClient.phone || '').replace(/\D/g, '');

    const matchesClient = (r) => {
      const rClientId = String(r.clientId || '').trim();
      if (cId && rClientId === cId) return true;
      if (cUid && rClientId === cUid) return true;
      const rDocRaw = String(r.clientDocId || '').trim();
      if (rDocRaw && rawDoc) {
        if (rDocRaw.toLowerCase() === rawDoc.toLowerCase()) return true;
        const rNorm = rDocRaw.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
        if (normDoc && rNorm === normDoc) return true;
        const rDigits = rDocRaw.replace(/\D/g, '');
        if (digitsDoc && digitsDoc.length >= 5 && rDigits === digitsDoc) return true;
      }
      const rPhone = String(r.clientPhone || '').replace(/\D/g, '');
      if (cPhone && cPhone.length >= 7 && rPhone === cPhone) return true;
      return false;
    };

    const currentStoreLower = String(safeStore.name || '').toLowerCase();

    const fromRedemptions = (redemptions || []).filter(r => {
      if (!isMatchStore(r.storeId, safeStore.id, r.storeName, safeStore.name)) return false;
      const titleLower = String(r.rewardTitle || r.title || '').toLowerCase();
      if (!currentStoreLower.includes('smart') && (titleLower.startsWith('smart:') || titleLower.includes('gym promo'))) return false;
      if (!matchesClient(r)) return false;
      const st = String(r.status || 'DISPONIBLE').toUpperCase();
      if (st === 'USADO' || st === 'APROBADO' || st === 'RECHAZADO' || st === 'CANCELADO' || r.used === true) return false;
      return (r.type === 'PROMO_COUPON' || r.type === 'DISCOUNT_COUPON' || r.isWelcomeCoupon === true || r.isPromotionalCoupon === true);
    }).map(r => ({
      ...r,
      status: 'DISPONIBLE'
    }));

    // También incluir cupones reclamados en storePromotionsList que aún no hayan sido marcados como USADO en redemptions
    const usedPromoIds = new Set(
      (redemptions || [])
        .filter(r => matchesClient(r) && (String(r.status || '').toUpperCase() === 'USADO' || r.used === true))
        .map(r => r.promoId)
        .filter(Boolean)
    );
    const activePromoIdsInList = new Set(fromRedemptions.map(r => r.promoId).filter(Boolean));
    const activeVoucherCodesInList = new Set(fromRedemptions.map(r => r.id || r.voucherCode).filter(Boolean));

    const synthesizedFromPromos = [];
    (storePromotionsList || []).forEach(promo => {
      if (!promo || !promo.id) return;
      if (!isMatchStore(promo.storeId, safeStore.id, promo.storeName, safeStore.name)) return;
      const promoTitleLower = String(promo.title || '').toLowerCase();
      if (!currentStoreLower.includes('smart') && (promoTitleLower.startsWith('smart:') || promoTitleLower.includes('gym promo'))) return;
      const claimedIds = Array.isArray(promo.claimedUserIds) ? promo.claimedUserIds.map(x => String(x).trim()) : [];
      const claimedByClient = (cId && claimedIds.includes(cId)) || (cUid && claimedIds.includes(cUid));
      if (!claimedByClient) return;
      if (usedPromoIds.has(promo.id) || activePromoIdsInList.has(promo.id)) return;

      const savedCode = (promo.claimedVouchers && (promo.claimedVouchers[cId] || promo.claimedVouchers[cUid]))
        || `CUPON-${String(promo.id).slice(-6)}-${String(cId || cUid).slice(-4).toUpperCase()}`;
      if (activeVoucherCodesInList.has(savedCode)) return;

      // Verificar si ese código ya fue usado en redemptions
      const alreadyUsedByCode = (redemptions || []).some(
        r => (r.id === savedCode || r.voucherCode === savedCode) && (String(r.status || '').toUpperCase() === 'USADO' || r.used === true)
      );
      if (alreadyUsedByCode) return;

      synthesizedFromPromos.push({
        id: savedCode,
        voucherCode: savedCode,
        promoId: promo.id,
        clientId: cId || cUid,
        clientDocId: rawDoc,
        clientName: identifiedClient.name || 'Cliente',
        clientPhone: identifiedClient.phone || '',
        storeId: safeStore.id,
        storeName: safeStore.name,
        title: promo.title,
        rewardTitle: promo.title,
        description: promo.message || '',
        type: 'PROMO_COUPON',
        isPromotionalCoupon: true,
        badgeType: promo.badgeType || 'PROMO',
        status: 'DISPONIBLE',
        used: false
      });
    });

    return [...fromRedemptions, ...synthesizedFromPromos];
  }, [identifiedClient, redemptions, storePromotionsList, safeStore.id, safeStore.name]);

  // Canjear / usar un cupón directamente SIN necesidad de registrar una venta
  const handleRedeemCouponWithoutSale = async (coupon) => {
    if (isSubscriptionBlocked) {
      if (onNotify) onNotify('⚠️ Para canjear cupones debes adquirir una membresía de fidely PRO.', 'warning');
      setActiveTab('MEMBERSHIP');
      return;
    }
    if (!coupon || !identifiedClient) return;
    const usedCouponId = coupon.id || coupon.voucherCode;
    const nowIso = new Date().toISOString();
    const coupUpdate = {
      ...coupon,
      id: usedCouponId,
      voucherCode: coupon.voucherCode || usedCouponId,
      clientId: coupon.clientId || identifiedClient.id,
      clientDocId: coupon.clientDocId || identifiedClient.cedula || identifiedClient.docId || '',
      clientName: coupon.clientName || identifiedClient.name || 'Cliente',
      storeId: safeStore.id,
      storeName: safeStore.name,
      status: 'USADO',
      used: true,
      usedAt: nowIso,
      saleReference: 'CANJE-DIRECTO-SIN-VENTA',
      usedAtStoreId: safeStore.id,
      usedAtStoreName: safeStore.name
    };

    if (db && usedCouponId) {
      try {
        await setDoc(doc(db, 'redemptions', usedCouponId), coupUpdate, { merge: true });
      } catch (eCoup) {
        console.warn('Error marcando cupón como USADO sin venta en Firestore:', eCoup);
      }
    }

    setRedemptions(prev => {
      const exists = (prev || []).some(r => r.id === usedCouponId || r.voucherCode === usedCouponId);
      if (exists) {
        return prev.map(r => (r.id === usedCouponId || r.voucherCode === usedCouponId) ? { ...r, ...coupUpdate } : r);
      }
      return [coupUpdate, ...(prev || [])];
    });

    if (selectedSaleCoupon && (selectedSaleCoupon.id === usedCouponId || selectedSaleCoupon.voucherCode === usedCouponId)) {
      setSelectedSaleCoupon(null);
    }

    if (coupon.isWelcomeCoupon && identifiedClient?.id && db) {
      try {
        await updateDoc(doc(db, 'clients', identifiedClient.id), {
          hasConsumedWelcome: true,
          hasClaimedWelcomeCoupon: true,
          welcomeConsumedAt: nowIso
        });
      } catch (eWel) { }
    }

    const newMovement = {
      id: `MOV-CUPON-${Date.now()}`,
      date: nowIso.replace('T', ' ').substring(0, 16),
      clientId: identifiedClient.id,
      clientName: identifiedClient.name,
      storeId: safeStore.id,
      storeName: safeStore.name,
      type: 'CANJE_PREMIO',
      description: `Cupón canjeado (Sin registro de venta): ${coupon.rewardTitle || coupon.title} (${coupon.voucherCode || usedCouponId})`,
      points: 0,
      amountUsd: 0
    };
    setMovements(prev => [newMovement, ...(prev || [])]);
    saveMovement(newMovement);

    if (onNotify) {
      onNotify(`✅ Cupón "${coupon.rewardTitle || coupon.title}" validado y marcado como USADO para ${identifiedClient.name} (Sin registro de venta).`, 'success');
    }
  };

  // Cálculo del descuento del cupón promocional seleccionado
  const activeCouponDiscountUsd = useMemo(() => {
    if (!selectedSaleCoupon || !identifiedClient) return 0;
    const type = selectedSaleCoupon.couponType || selectedSaleCoupon.type;
    const val = parseFloat(selectedSaleCoupon.couponValue) || 0;
    const title = (selectedSaleCoupon.rewardTitle || selectedSaleCoupon.title || '').toString();

    // 1. Descuento fijo en USD
    if (type === 'FIXED_USD' && val > 0) {
      return Math.min(amountUsd, val);
    }
    if (selectedSaleCoupon.nominalValueUsd && Number(selectedSaleCoupon.nominalValueUsd) > 0) {
      return Math.min(amountUsd, Number(selectedSaleCoupon.nominalValueUsd));
    }

    // 2. Descuento porcentual
    if (type === 'PERCENT' && val > 0) {
      return parseFloat(((amountUsd * val) / 100).toFixed(2));
    }
    const matchPercent = title.match(/(\d+(\.\d+)?)\s*%/);
    if (matchPercent) {
      const p = parseFloat(matchPercent[1]);
      if (p > 0 && p <= 100) {
        return parseFloat(((amountUsd * p) / 100).toFixed(2));
      }
    }

    // 3. Monto en USD detectado en el título (ej: "US$ 5" o "$5")
    const matchUsd = title.match(/(?:US\$|\$)\s*(\d+(\.\d+)?)/i);
    if (matchUsd) {
      const u = parseFloat(matchUsd[1]);
      if (u > 0) return Math.min(amountUsd, u);
    }

    return 0;
  }, [selectedSaleCoupon, identifiedClient, amountUsd]);

  // Additional manual saldo chosen by cashier if applicable
  const remainingAmountAfterCredits = Math.max(0, amountUsd - activeQrCreditUsd - activeCouponDiscountUsd);
  const effectiveManualDiscountUsd = Math.min(applyLocalDiscountUsd, remainingAmountAfterCredits, storeAvailableDiscountUsd);
  const effectiveManualDiscountPts = Math.round(effectiveManualDiscountUsd / config.pointValueUsd);

  // Total saldo and discounts applied to this purchase
  const totalAppliedSaldoUsd = activeQrCreditUsd + activeCouponDiscountUsd + effectiveManualDiscountUsd;
  const totalAppliedSaldoPts = activeQrCreditPts + effectiveManualDiscountPts;

  // Net amount to pay at register
  const netAmountUsd = Math.max(0, amountUsd - totalAppliedSaldoUsd);
  const netAmountVes = netAmountUsd * config.vesExchangeRate;

  // Split payment calculations
  const paidCashUsd = parseFloat(paymentBreakdown.cashUsd) || 0;
  const paidZelleUsd = parseFloat(paymentBreakdown.zelleUsd) || 0;
  const totalPaidUsdCurrency = paidCashUsd + paidZelleUsd;

  const paidCashVes = parseFloat(paymentBreakdown.cashVes) || 0;
  const paidPosVes = parseFloat(paymentBreakdown.posDebitVes) || 0;
  const paidPagoMovilVes = parseFloat(paymentBreakdown.pagoMovilVes) || 0;
  const paidTransferVes = parseFloat(paymentBreakdown.transferVes) || 0;
  const totalPaidVesCurrency = paidCashVes + paidPosVes + paidPagoMovilVes + paidTransferVes;

  const totalPaidConvertedUsd = totalPaidUsdCurrency + (totalPaidVesCurrency / (config.vesExchangeRate || 1));
  const remainingDueUsd = Math.max(0, netAmountUsd - totalPaidConvertedUsd);
  const remainingDueVes = remainingDueUsd * (config.vesExchangeRate || 1);
  const changeDueUsd = Math.max(0, totalPaidConvertedUsd - netAmountUsd);
  const changeDueVes = changeDueUsd * (config.vesExchangeRate || 1);

  // Business Rules: RN-02 (Monto mínimo definido por la tienda), RN-03 (% de retorno por tienda, por defecto 5%), RN-05 (Floor rounding)
  const isEligible = netAmountUsd >= storeMinPurchase;
  const storePercent = parseFloat(safeStore?.cashbackPercent ?? config?.defaultCashbackPercent ?? 5.0);
  const pointVal = config?.pointValueUsd || 0.05;
  const cashbackAmountUsd = isEligible ? (netAmountUsd * (storePercent / 100)) : 0;
  const pointsToEarn = isEligible ? Math.floor(cashbackAmountUsd / pointVal) : 0;
  const nominalRewardValue = (pointsToEarn * pointVal).toFixed(2);

  // Check duplicate invoice reference (RN-06)
  const isDuplicateRef = invoiceRef.trim() !== '' && purchases.some(p =>
    p.reference.trim().toUpperCase() === invoiceRef.trim().toUpperCase() && p.status !== 'ANULADA'
  );

  // Cart Management Handlers
  const handleAddToCart = (product) => {
    setCartItems(prev => {
      const existing = prev.find(i => i.id === product.id);
      if (existing) {
        return prev.map(i => i.id === product.id ? { ...i, quantity: i.quantity + 1 } : i);
      }
      return [...prev, {
        id: product.id,
        code: product.code || '',
        name: product.name,
        category: product.category || 'Producto',
        priceUsd: parseFloat(product.priceUsd) || 0,
        taxType: product.taxType || 'GRAVABLE_16',
        quantity: 1
      }];
    });
    onNotify(`"${product.name}" agregado a la factura`, 'success');
  };

  const handleUpdateItemQty = (itemId, delta) => {
    setCartItems(prev => prev.map(item => {
      if (item.id === itemId) {
        const newQty = item.quantity + delta;
        return newQty > 0 ? { ...item, quantity: newQty } : null;
      }
      return item;
    }).filter(Boolean));
  };

  const handleRemoveFromCart = (itemId) => {
    setCartItems(prev => prev.filter(i => i.id !== itemId));
  };

  const handleAddQuickItem = (e) => {
    e.preventDefault();
    if (!quickItemForm.name.trim() || !quickItemForm.priceUsd || parseFloat(quickItemForm.priceUsd) <= 0) {
      onNotify('Por favor ingresa una descripción y un precio válido', 'error');
      return;
    }
    const newItem = {
      id: `ITEM-CUSTOM-${Date.now().toString().slice(-5)}`,
      code: 'LIBRE',
      name: quickItemForm.name.trim(),
      category: 'Concepto Manual',
      priceUsd: parseFloat(quickItemForm.priceUsd),
      taxType: quickItemForm.taxType,
      quantity: parseInt(quickItemForm.quantity) || 1
    };
    setCartItems(prev => [...prev, newItem]);
    setShowQuickItemModal(false);
    setQuickItemForm({ name: '', priceUsd: '', quantity: 1, taxType: 'GRAVABLE_16' });
    onNotify('Ítem libre agregado a la factura', 'success');
  };

  // Product Catalog Management Handlers
  const handleSaveProduct = (e) => {
    e.preventDefault();
    if (isSubscriptionBlocked) {
      if (onNotify) onNotify('⚠️ Para guardar productos en el catálogo debes adquirir una membresía de fidely PRO.', 'warning');
      setActiveTab('MEMBERSHIP');
      return;
    }
    if (!productForm.name.trim() || !productForm.priceUsd || parseFloat(productForm.priceUsd) <= 0) {
      onNotify('Ingresa nombre y precio válido en USD', 'error');
      return;
    }
    const cleanId = editingProduct ? editingProduct.id : `PROD-${Date.now().toString().slice(-6)}`;
    const productData = {
      id: cleanId,
      storeId: safeStore.id,
      code: productForm.code.trim().toUpperCase() || `SKU-${Date.now().toString().slice(-4)}`,
      name: productForm.name.trim(),
      category: productForm.category,
      priceUsd: parseFloat(productForm.priceUsd),
      taxType: productForm.taxType,
      isService: Boolean(productForm.isService),
      stock: parseInt(productForm.stock) || 0,
      updatedAt: new Date().toISOString()
    };

    if (editingProduct) {
      setProducts(prev => prev.map(p => p.id === cleanId ? productData : p));
      onNotify('Producto actualizado correctamente en el catálogo', 'success');
    } else {
      setProducts(prev => [productData, ...prev]);
      onNotify('Nuevo producto añadido al catálogo de la tienda', 'success');
    }

    setShowProductModal(false);
    setEditingProduct(null);
    setProductForm({ code: '', name: '', category: 'Servicio', priceUsd: 10, taxType: 'GRAVABLE_16', isService: true, stock: 100 });
  };

  const handleDeleteProduct = (productId) => {
    if (window.confirm('¿Seguro que deseas eliminar este producto del catálogo?')) {
      setProducts(prev => prev.filter(p => p.id !== productId));
      removeProduct(productId).catch(() => { });
      onNotify('Producto eliminado del catálogo', 'info');
    }
  };

  // Handle register purchase
  const handleRegisterPurchase = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (isSubscriptionBlocked) {
      if (onNotify) onNotify('⚠️ Para registrar ventas y facturar en caja debes adquirir una membresía de fidely PRO.', 'warning');
      setActiveTab('MEMBERSHIP');
      return;
    }
    if (!identifiedClient) {
      onNotify('Por favor busca e identifica a un cliente primero (RN-01)', 'error');
      return;
    }
    if (isItemsMode && cartItems.length === 0) {
      onNotify('Agrega al menos un producto o ítem a la factura', 'error');
      return;
    }
    if (!isItemsMode && rawAmount <= 0) {
      onNotify('Ingresa un monto de compra válido mayor a 0', 'error');
      return;
    }
    const finalRef = invoiceRef.trim() ? invoiceRef.trim().toUpperCase() : `FAC-${Date.now().toString().slice(-5)}`;
    if (isDuplicateRef) {
      onNotify(`La referencia ${invoiceRef} ya fue procesada anteriormente (RN-06 No Duplicidad)`, 'error');
      return;
    }

    const newPurchaseId = `PUR-${Date.now().toString().slice(-4)}`;
    const newMovementId = `MOV-${Date.now().toString().slice(-4)}`;
    const currentDate = new Date().toISOString().replace('T', ' ').slice(0, 16);

    const newPurchase = {
      id: newPurchaseId,
      clientId: identifiedClient.id,
      clientName: identifiedClient.name,
      clientDocId: identifiedClient.docId || '',
      storeId: selectedStore.id,
      storeName: selectedStore.name,
      amountUsd: parseFloat(amountUsd.toFixed(2)),
      amountVes: parseFloat(amountVes.toFixed(2)),
      discountAppliedUsd: parseFloat(totalAppliedSaldoUsd.toFixed(2)),
      discountAppliedPts: totalAppliedSaldoPts,
      qrCreditAppliedUsd: activeQrCreditUsd,
      couponDiscountUsd: activeCouponDiscountUsd,
      couponApplied: selectedSaleCoupon ? {
        id: selectedSaleCoupon.id,
        voucherCode: selectedSaleCoupon.voucherCode,
        title: selectedSaleCoupon.rewardTitle || selectedSaleCoupon.title,
        discountUsd: activeCouponDiscountUsd
      } : null,
      netAmountUsd: parseFloat(netAmountUsd.toFixed(2)),
      currencyApplied: currency,
      exchangeRate: config.vesExchangeRate,
      reference: finalRef,
      controlNumber: `CTRL-${Date.now().toString().slice(-6)}`,
      billingMode: isItemsMode ? 'ITEMS' : 'QUICK',
      items: isItemsMode ? cartItems : [{
        name: 'Venta por Monto Global',
        quantity: 1,
        priceUsd: amountUsd,
        priceVes: amountVes,
        taxType: 'GRAVABLE_16'
      }],
      taxBreakdown: {
        subtotalUsd: isItemsMode ? parseFloat(cartSubtotalUsd.toFixed(2)) : parseFloat((amountUsd / 1.16).toFixed(2)),
        exemptTotalUsd: isItemsMode ? parseFloat(cartExemptUsd.toFixed(2)) : 0,
        taxableBase16Usd: isItemsMode ? parseFloat(cartTaxable16BaseUsd.toFixed(2)) : parseFloat((amountUsd / 1.16).toFixed(2)),
        tax16Usd: isItemsMode ? parseFloat(cartTax16Usd.toFixed(2)) : parseFloat((amountUsd - (amountUsd / 1.16)).toFixed(2)),
        exchangeRate: config.vesExchangeRate
      },
      payments: { ...paymentBreakdown },
      pointsEarned: pointsToEarn,
      status: 'VALIDADA',
      date: currentDate,
      cashier: selectedStore.manager || 'Cajero de Turno'
    };

    // Notice: activeQrCreditPts was already deducted when approved.
    // We only deduct additional manual points (effectiveManualDiscountPts)
    const currentStorePts = (identifiedClient.storeBalances && identifiedClient.storeBalances[selectedStore.id]) || 0;
    const newStorePts = Math.max(0, currentStorePts - effectiveManualDiscountPts) + pointsToEarn;
    const newBalance = Math.max(0, identifiedClient.pointsBalance - effectiveManualDiscountPts) + pointsToEarn;
    const newStoreBalances = {
      ...(identifiedClient.storeBalances || {}),
      [selectedStore.id]: newStorePts
    };

    // Gestión de Tarjeta de Fidelización exclusiva de la tienda (Cada tienda tiene su tarjeta)
    const clientCards = identifiedClient.loyaltyCards || [];
    const existingCard = getClientStoreCard(identifiedClient);
    let updatedLoyaltyCards = [...clientCards];
    let cardCreatedInPurchase = false;

    if (!existingCard) {
      // Primera compra en esta tienda: Se crea automáticamente la tarjeta de fidelización con su 1er sello
      const storeRewards = (safeStore.stampRewards && safeStore.stampRewards.length > 0)
        ? safeStore.stampRewards
        : [{ id: 'def_rew', stamps: Number(safeStore.stampsTarget || 6), title: safeStore.rewardTitle || 'Premio de Fidelidad', icon: '🎁' }];
      const maxStamps = Math.min(
        MAX_STAMPS_PER_CARD,
        Math.max(...storeRewards.map(r => Math.min(MAX_STAMPS_PER_CARD, Number(r.stamps) || 6)), Math.min(MAX_STAMPS_PER_CARD, Number(safeStore.stampsTarget || 6)))
      );

      const newCard = {
        id: `CARD-${safeStore.id}-${(identifiedClient.id || 'CLI').replace(/[^a-zA-Z0-9]/g, '').slice(-4)}`,
        storeId: safeStore.id,
        storeName: safeStore.name,
        storeCategory: safeStore.category || 'Comercio Aliado',
        cardColor: safeStore.cardColor || safeStore.design?.cardColor || '#70092B',
        cardGradient: safeStore.cardGradient || safeStore.design?.cardGradient || '#70092B',
        logo: safeStore.logo || null,
        stampIcon: safeStore.stampIcon || safeStore.design?.stampIcon || 'star',
        stampsTarget: maxStamps,
        currentStamps: Math.min(maxStamps, WELCOME_GIFT_STAMPS + 1), // 2 sellos de regalo + 1 sello por su primera compra
        stampRewards: storeRewards,
        rewardTitle: safeStore.rewardTitle || safeStore.currentReward || 'Premio de Fidelidad en Tienda',
        stampCondition: safeStore.stampCondition || '1 sello por cada compra elegible',
        status: 'ACTIVA',
        createdAt: new Date().toISOString(),
        lastStampAt: new Date().toISOString()
      };
      updatedLoyaltyCards.push(newCard);
      cardCreatedInPurchase = true;
    } else {
      // Ya tiene tarjeta: se incrementa 1 sello acumulativo (respetando los 2 iniciales de regalo)
      const baseStamps = !(Number(existingCard.completedCycles || 0) > 0)
        ? Math.max(Number(existingCard.currentStamps) || 0, WELCOME_GIFT_STAMPS)
        : (Number(existingCard.currentStamps) || 0);
      const nextStamps = baseStamps + 1;
      const storeRewards = (safeStore.stampRewards && safeStore.stampRewards.length > 0)
        ? safeStore.stampRewards
        : (existingCard.stampRewards || [{ id: 'def_rew', stamps: Number(existingCard.stampsTarget || 6), title: existingCard.rewardTitle || 'Premio de Fidelidad', icon: '🎁' }]);
      const maxStamps = Math.max(...storeRewards.map(r => Number(r.stamps) || 6), Number(safeStore.stampsTarget || existingCard.stampsTarget || 6));

      updatedLoyaltyCards = updatedLoyaltyCards.map(c =>
        (c.id === existingCard.id || c.storeId === existingCard.storeId || isMatchStore(c.storeId, safeStore.id, c.storeName, safeStore.name))
          ? {
            ...c,
            storeId: safeStore.id,
            storeName: safeStore.name,
            cardColor: safeStore.cardColor || c.cardColor,
            cardGradient: safeStore.cardGradient || c.cardGradient,
            logo: safeStore.logo || c.logo,
            stampIcon: safeStore.stampIcon || c.stampIcon,
            stampsTarget: maxStamps,
            stampRewards: storeRewards,
            rewardTitle: safeStore.rewardTitle || c.rewardTitle,
            currentStamps: nextStamps, // Acumulación continua para elegir cualquier premio
            lastStampAt: new Date().toISOString()
          }
          : c
      );
    }

    // Update clients
    const updatedClients = clients.map(cl => {
      if (cl.id === identifiedClient.id) {
        return {
          ...cl,
          pointsBalance: newBalance,
          storeBalances: newStoreBalances,
          loyaltyCards: updatedLoyaltyCards,
          totalSpentUsd: parseFloat(((cl.totalSpentUsd || 0) + netAmountUsd).toFixed(2))
        };
      }
      return cl;
    });

    // Si la compra otorgó sello y el cliente vino referido por primera vez en este local, acreditar +1 sello al referidor
    const updatedReferredObj = updatedClients.find(cl => cl.id === identifiedClient.id);
    const minReqForRef = parseFloat(safeStore.minPurchaseForStamp ?? safeStore.minPurchaseUsd ?? 0) || 0;
    if (updatedReferredObj && netAmountUsd >= minReqForRef) {
      processReferralStampBonus({
        referredClient: updatedReferredObj,
        store: safeStore,
        clients: updatedClients,
        setClients,
        setRedemptions,
        onNotify
      });
    }

    const newMovements = [];
    if (effectiveManualDiscountPts > 0) {
      newMovements.push({
        id: `MOV-SLD-${Date.now().toString().slice(-4)}`,
        clientId: identifiedClient.id,
        type: 'SALDO_LOCAL',
        points: -effectiveManualDiscountPts,
        balanceAfter: identifiedClient.pointsBalance - effectiveManualDiscountPts,
        reference: finalRef,
        storeId: selectedStore.id,
        storeName: selectedStore.name,
        authorizedBy: selectedStore.manager || 'Cajero de Turno',
        date: currentDate,
        notes: `Saldo adicional de puntos en caja: -US$${effectiveManualDiscountUsd.toFixed(2)} (-${effectiveManualDiscountPts} pts)`
      });
    }

    newMovements.push({
      id: newMovementId,
      clientId: identifiedClient.id,
      type: 'ACREDITACION',
      points: pointsToEarn,
      balanceAfter: newBalance,
      reference: finalRef,
      storeId: selectedStore.id,
      storeName: selectedStore.name,
      authorizedBy: selectedStore.manager || 'Cajero de Turno',
      date: currentDate,
      notes: isEligible
        ? `Compra mayor a US$25 elegible: US$${netAmountUsd.toFixed(2)} (${netAmountVes.toFixed(2)} VES)`
        : `Compra no elegible (< US$${config.minPurchaseUsd})`
    });

    setPurchases([newPurchase, ...purchases]);
    setMovements([...newMovements, ...movements]);
    setClients(updatedClients);

    // Si este cliente vino referido y aún no se ha premiado al referidor en esta tienda, acreditar +1 sello
    processReferralStampBonus({
      referredClient: updatedClientDoc,
      store: safeStore,
      clients: updatedClients,
      setClients,
      setRedemptions,
      onNotify
    });
    setIdentifiedClient(updatedClients.find(c => c.id === identifiedClient.id));

    // Si se aplicó un cupón de promoción o bienvenida en la venta, marcarlo como USADO en Firestore y memoria
    if (selectedSaleCoupon) {
      const usedCouponId = selectedSaleCoupon.id;
      const coupUpdate = {
        status: 'USADO',
        used: true,
        usedAt: new Date().toISOString(),
        saleReference: finalRef,
        usedAtStoreId: selectedStore.id,
        usedAtStoreName: selectedStore.name
      };
      if (db && usedCouponId) {
        try {
          setDoc(doc(db, 'redemptions', usedCouponId), { ...selectedSaleCoupon, ...coupUpdate, id: usedCouponId }, { merge: true });
        } catch (eCoup) {
          console.warn('Error actualizando cupón a USADO en Firestore:', eCoup);
        }
      }
      setRedemptions(prev => {
        const exists = (prev || []).some(r => r.id === usedCouponId);
        if (exists) return prev.map(r => r.id === usedCouponId ? { ...r, ...coupUpdate } : r);
        return [{ ...selectedSaleCoupon, ...coupUpdate, id: usedCouponId }, ...(prev || [])];
      });

      // Si fue cupón de bienvenida, actualizar estado en el cliente
      if (selectedSaleCoupon.isWelcomeCoupon && identifiedClient?.id && db) {
        try {
          updateDoc(doc(db, 'clients', identifiedClient.id), {
            hasConsumedWelcome: true,
            hasClaimedWelcomeCoupon: true,
            welcomeConsumedAt: new Date().toISOString()
          });
        } catch (eWel) { }
      }
    }

    const updatedCardForTicket = updatedLoyaltyCards.find(c =>
      isMatchStore(c.storeId, safeStore.id, c.storeName, safeStore.name)
    );
    const ticketStampsCount = updatedCardForTicket ? Number(updatedCardForTicket.currentStamps || 0) : 0;
    const ticketStampsTarget = updatedCardForTicket ? Number(updatedCardForTicket.stampsTarget || safeStore.stampsTarget || 6) : Number(safeStore.stampsTarget || 6);

    // Show ticket
    setCompletedTicket({
      ...newPurchase,
      newBalance,
      newStoreBalance: newStorePts,
      stampEarned: isEligible ? 1 : 0,
      newStampsCount: ticketStampsCount,
      stampsTarget: ticketStampsTarget,
      minPurchaseUsd: storeMinPurchase,
      client: identifiedClient
    });

    onNotify(
      cardCreatedInPurchase
        ? `¡Venta registrada! Se creó la Tarjeta de Fidelización de "${selectedStore.name}" con su 1er sello.`
        : (isEligible
          ? `¡Venta registrada con éxito! +1 sello acreditado (${ticketStampsCount}/${ticketStampsTarget} sellos).`
          : `¡Venta registrada! (monto menor a US$${storeMinPurchase.toFixed(2)} no genera sello)`),
      'success'
    );

    // Reset form and approved QR credit
    setSelectedSaleCoupon(null);
    setAmountInput('');
    setInvoiceRef('');
    setCartItems([]);
    setShowSplitPaymentModal(false);
    setPaymentBreakdown({ cashUsd: '', cashVes: '', posDebitVes: '', pagoMovilVes: '', pagoMovilRef: '', zelleUsd: '', zelleRef: '', transferVes: '', transferRef: '' });
    setApplyLocalDiscountUsd(0);
    setApprovedQrCredit(null);
  };

  // Quick create client
  const handleCreateClient = (e) => {
    e.preventDefault();
    if (!newClientForm.name.trim() || !newClientForm.phone.trim() || !newClientForm.docId.trim()) {
      onNotify('Por favor completa nombre, teléfono y documento', 'error');
      return;
    }

    // Validar duplicados de Cédula, Correo Electrónico y Teléfono
    const dupCheck = checkDuplicateClient({
      docId: newClientForm.docId,
      email: newClientForm.email,
      phone: newClientForm.phone,
      name: newClientForm.name
    }, clients);

    if (dupCheck.isDuplicate) {
      const existing = dupCheck.existingClient;
      if (existing) {
        setIdentifiedClient(existing);
        setShowNewClientModal(false);
        setNewClientForm({ name: '', phone: '', docId: '', email: '' });
        onNotify(`${dupCheck.message} Seleccionado automáticamente para el cobro.`, 'info');
      } else {
        onNotify(dupCheck.message, 'error');
      }
      return;
    }

    const newClient = {
      id: `CLI-0${clients.length + 1}`,
      name: newClientForm.name.trim(),
      phone: newClientForm.phone.trim(),
      email: newClientForm.email.trim() || `${newClientForm.name.toLowerCase().replace(/\s+/g, '.')}@email.com`,
      docId: newClientForm.docId.trim().toUpperCase(),
      tier: 'Bronce',
      pointsBalance: 0,
      storeBalances: (stores || []).reduce((acc, st) => ({ ...acc, [st.id]: 0 }), {}),
      pointsExpiringSoon: 0,
      expiringDate: null,
      joinDate: new Date().toISOString().split('T')[0],
      qrCode: `FIDELY-${newClientForm.docId.trim().toUpperCase()}`,
      status: 'ACTIVO',
      totalSpentUsd: 0
    };

    setClients([...clients, newClient]);
    setIdentifiedClient(newClient);
    setShowNewClientModal(false);
    setNewClientForm({ name: '', phone: '', docId: '', email: '' });
    onNotify(`Cliente ${newClient.name} registrado con éxito`, 'success');
  };

  // Direct redemption at POS (RN-08: Acumulación y canje independiente por local)
  const handleRedeemAtPOS = (reward) => {
    if (!identifiedClient) {
      onNotify('Identifica al cliente para procesar el canje', 'error');
      return;
    }
    const storeAvailablePts = (identifiedClient.storeBalances && identifiedClient.storeBalances[selectedStore.id]) || 0;
    if (storeAvailablePts < config.minRedemptionPoints) {
      onNotify(`El cliente debe acumular un mínimo de ${config.minRedemptionPoints} puntos en este local para canjear (RN-08). Saldo en ${selectedStore.name}: ${storeAvailablePts} pts`, 'error');
      return;
    }
    if (storeAvailablePts < reward.pointsCost) {
      onNotify(`Saldo insuficiente en este local (${selectedStore.name}): tiene ${storeAvailablePts} pts acumulados aquí vs ${reward.pointsCost} requeridos`, 'error');
      return;
    }

    const newStorePts = storeAvailablePts - reward.pointsCost;
    const newStoreBalances = {
      ...(identifiedClient.storeBalances || {}),
      [selectedStore.id]: newStorePts
    };
    const newBalance = Math.max(0, identifiedClient.pointsBalance - reward.pointsCost);
    const voucherCode = `CANJE-${Math.floor(10000 + Math.random() * 90000)}`;
    const currentDate = new Date().toISOString().replace('T', ' ').slice(0, 16);

    const newRedemption = {
      id: `RED-${Date.now().toString().slice(-4)}`,
      voucherCode,
      clientId: identifiedClient.id,
      clientName: identifiedClient.name,
      rewardId: reward.id,
      rewardTitle: reward.title,
      pointsCost: reward.pointsCost,
      nominalValueUsd: reward.nominalValueUsd,
      status: 'USADO',
      dateGenerated: currentDate,
      dateUsed: currentDate,
      storeId: selectedStore.id,
      storeName: selectedStore.name,
      authorizedBy: selectedStore.manager || 'Cajero'
    };

    const newMovement = {
      id: `MOV-${Date.now().toString().slice(-4)}`,
      clientId: identifiedClient.id,
      type: 'CANJE',
      points: -reward.pointsCost,
      balanceAfter: newBalance,
      reference: voucherCode,
      storeId: selectedStore.id,
      storeName: selectedStore.name,
      authorizedBy: selectedStore.manager || 'Cajero',
      date: currentDate,
      notes: `Canje en ${selectedStore.name}: ${reward.title} (-${reward.pointsCost} pts en este local)`
    };

    const updatedClients = clients.map(cl =>
      cl.id === identifiedClient.id ? { ...cl, pointsBalance: newBalance, storeBalances: newStoreBalances } : cl
    );

    setClients(updatedClients);

    // Si este cliente vino referido y aún no se ha premiado al referidor en esta tienda, acreditar +1 sello
    processReferralStampBonus({
      referredClient: updatedClientDoc,
      store: safeStore,
      clients: updatedClients,
      setClients,
      setRedemptions,
      onNotify
    });
    setIdentifiedClient(updatedClients.find(c => c.id === identifiedClient.id));
    setRedemptions([newRedemption, ...redemptions]);
    setMovements([newMovement, ...movements]);

    onNotify(`¡Canje aprobado! Se descontaron ${reward.pointsCost} puntos en "${selectedStore.name}" por "${reward.title}"`, 'success');
  };

  // Submit custom store reward proposal to Admin for approval
  const handleSubmitRewardProposal = (e) => {
    e.preventDefault();
    if (!rewardProposalForm.title.trim()) {
      onNotify('Por favor indica el nombre del beneficio o recompensa.', 'error');
      return;
    }
    const minPts = config.minRedemptionPoints || 100;
    const pts = parseInt(rewardProposalForm.pointsCost, 10) || 100;
    if (pts < minPts) {
      onNotify(`El costo mínimo según la Regla RN-08 es de ${minPts} puntos (US$${(minPts * (config.pointValueUsd || 0.05)).toFixed(2)}).`, 'error');
      return;
    }

    const calculatedUsd = parseFloat(rewardProposalForm.nominalValueUsd) || (pts * (config.pointValueUsd || 0.05));
    const stampsCostParsed = parseInt(rewardProposalForm.stampsCost, 10) || 6;

    const newReward = {
      id: `REW-${Date.now().toString(36).toUpperCase()}`,
      title: rewardProposalForm.title.trim(),
      description: rewardProposalForm.description.trim() || `Beneficio exclusivo en ${safeStore.name}`,
      category: rewardProposalForm.category || 'Cortesía',
      pointsCost: pts,
      stampsCost: stampsCostParsed,
      nominalValueUsd: parseFloat(calculatedUsd.toFixed(2)),
      validityDays: parseInt(rewardProposalForm.validityDays, 10) || 30,
      availableStock: parseInt(rewardProposalForm.availableStock, 10) || 50,
      applicableStores: [safeStore.id],
      createdStoreId: safeStore.id,
      createdStoreName: safeStore.name,
      status: 'PENDIENTE', // Sent to System Admin for approval
      createdAt: new Date().toISOString(),
      iconName: 'Gift'
    };

    if (typeof setRewards === 'function') {
      setRewards(prev => [...prev, newReward]);
    }
    saveReward(newReward).catch(err => console.warn('[Firebase] Error guardando propuesta de recompensa:', err));
    onNotify(`¡Propuesta enviada con éxito! La recompensa "${newReward.title}" quedó en estado PENDIENTE de aprobación por el Administrador.`, 'success');
    setShowProposeRewardModal(false);
    setRewardProposalForm({
      title: '',
      description: '',
      category: 'Cortesía',
      pointsCost: 100,
      stampsCost: 6,
      nominalValueUsd: 6.00,
      validityDays: 30,
      availableStock: 50
    });
    setRewardSubTab('STORE_CATALOG');
  };

  // Process Return / Refund (RN-07)
  const handleProcessReturn = (e) => {
    e.preventDefault();
    if (!returnModalPurchase) return;

    const purchase = returnModalPurchase;
    const isTotal = returnType === 'TOTAL';
    const retAmountNum = isTotal ? purchase.amountUsd : parseFloat(returnAmount);

    if (isNaN(retAmountNum) || retAmountNum <= 0 || retAmountNum > purchase.amountUsd) {
      onNotify('Monto a devolver inválido o superior al monto de la compra', 'error');
      return;
    }

    const pointsToRevert = isTotal
      ? purchase.pointsEarned
      : Math.floor(purchase.pointsEarned * (retAmountNum / purchase.amountUsd));

    const clientToUpdate = clients.find(c => c.id === purchase.clientId);
    const newBalance = Math.max(0, (clientToUpdate?.pointsBalance || 0) - pointsToRevert);
    const currentDate = new Date().toISOString().replace('T', ' ').slice(0, 16);

    const updatedPurchases = purchases.map(p => {
      if (p.id === purchase.id) {
        return {
          ...p,
          status: isTotal ? 'DEVUELTA' : 'DEVUELTA_PARCIAL',
          notes: `${isTotal ? 'Devolución total' : `Devolución parcial de $${retAmountNum}`}: ${returnReason}`
        };
      }
      return p;
    });

    const targetStoreId = purchase.storeId || selectedStore.id;
    const updatedClients = clients.map(c => {
      if (c.id === purchase.clientId) {
        const curStorePts = (c.storeBalances && c.storeBalances[targetStoreId]) || 0;
        const newStoreBalances = {
          ...(c.storeBalances || {}),
          [targetStoreId]: Math.max(0, curStorePts - pointsToRevert)
        };
        return { ...c, pointsBalance: newBalance, storeBalances: newStoreBalances };
      }
      return c;
    });

    const newMovement = {
      id: `MOV-${Date.now().toString().slice(-4)}`,
      clientId: purchase.clientId,
      type: 'REVERSION_DEVOLUCION',
      points: -pointsToRevert,
      balanceAfter: newBalance,
      reference: `DEV-${purchase.reference}`,
      storeId: selectedStore.id,
      storeName: selectedStore.name,
      authorizedBy: selectedStore.manager || 'Encargado de Tienda',
      date: currentDate,
      notes: `Reversión proporcional por ${returnReason} ($${retAmountNum} USD devueltos)`
    };

    setPurchases(updatedPurchases);
    setClients(updatedClients);

    // Si este cliente vino referido y aún no se ha premiado al referidor en esta tienda, acreditar +1 sello
    processReferralStampBonus({
      referredClient: updatedClientDoc,
      store: safeStore,
      clients: updatedClients,
      setClients,
      setRedemptions,
      onNotify
    });
    if (identifiedClient && identifiedClient.id === purchase.clientId) {
      setIdentifiedClient(updatedClients.find(c => c.id === purchase.clientId));
    }
    setMovements([newMovement, ...movements]);

    setReturnModalPurchase(null);
    setReturnAmount('');
    onNotify(`Devolución procesada. Se revirtieron ${pointsToRevert} puntos del cliente.`, 'success');
  };

  // Shift & Store Summary Calculations
  const safeStorePurchases = purchases.filter(p => isMatchStore(p.storeId, safeStore.id, p.storeName, safeStore.name));
  const validStorePurchases = safeStorePurchases.filter(p => p.status === 'VALIDADA');
  const shiftTotalUsd = validStorePurchases.reduce((sum, p) => sum + (p.netAmountUsd || p.amountUsd), 0);
  const shiftTotalVes = shiftTotalUsd * config.vesExchangeRate;
  const shiftPointsIssued = validStorePurchases.reduce((sum, p) => sum + (p.pointsEarned || 0), 0);
  const safeStoreRedemptions = redemptions.filter(r => isMatchStore(r.storeId, safeStore.id, r.storeName, safeStore.name));
  const shiftRedemptionsCount = safeStoreRedemptions.length;
  const shiftUniqueClientsCount = new Set(validStorePurchases.map(p => p.clientId)).size;

  const storeReportMetrics = useMemo(() => {
    const buckets = buildLastNDaysBuckets(7);
    const salesByDay = {};
    const redemptionsByDay = {};

    for (const p of validStorePurchases) {
      const day = toDayKey(p.createdAt || p.date);
      if (day) salesByDay[day] = (salesByDay[day] || 0) + (Number(p.netAmountUsd ?? p.amountUsd) || 0);
    }

    let stampsCount = 0;
    let rewardsClaimedCount = 0;
    for (const r of safeStoreRedemptions) {
      const isReward = r.type === 'STAMP_REWARD_CLAIM' || (r.rewardTitle && !String(r.rewardTitle).includes('+1 Sello'));
      if (isReward) {
        rewardsClaimedCount += 1;
      } else {
        stampsCount += 1;
      }
      const day = toDayKey(r.createdAt || r.dateGenerated || r.date);
      if (day) redemptionsByDay[day] = (redemptionsByDay[day] || 0) + 1;
    }

    const barData = buckets.map((b) => ({
      key: b.key,
      label: b.label,
      value: Number((salesByDay[b.key] || 0).toFixed(2)),
      secondaryValue: redemptionsByDay[b.key] || 0
    }));

    const absentRecurrent = findAbsentRecurrentClients({
      clients,
      purchases: safeStorePurchases,
      redemptions: safeStoreRedemptions,
      storeId: safeStore.id,
      minDaysAbsent: 10
    });

    const storeCardClientsCount = clients.filter((c) =>
      (c.loyaltyCards || []).some((card) => isMatchStore(card.storeId, safeStore.id, card.storeName, safeStore.name))
    ).length;
    const activeRecentCount = Math.max(0, storeCardClientsCount - absentRecurrent.length);

    return {
      barData,
      stampsCount,
      rewardsClaimedCount,
      absentRecurrent,
      activeRecentCount
    };
  }, [validStorePurchases, safeStoreRedemptions, safeStorePurchases, clients, safeStore.id, safeStore.name]);

  const filteredShiftPurchases = safeStorePurchases.filter(p => {
    if (!shiftSearchQuery.trim()) return true;
    const q = shiftSearchQuery.toLowerCase();
    return (
      (p.reference && p.reference.toLowerCase().includes(q)) ||
      (p.clientName && p.clientName.toLowerCase().includes(q)) ||
      (p.clientId && p.clientId.toLowerCase().includes(q))
    );
  });

  const counterQrUrl = typeof window !== 'undefined'
    ? `${window.location.origin}/?store=${safeStore.id}&action=redeem`
    : `https://fidelyclub.net/?store=${safeStore.id}&action=redeem`;

  const cashierDisplayName = currentUser?.name || safeStore.manager || 'Cajero en Turno';
  const cashierInitials = cashierDisplayName
    .split(' ')
    .map(w => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const todayDateStr = new Date().toLocaleDateString('es-VE', {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });

  const navModules = [
    { id: 'CARD_SETUP', label: 'Tarjeta de Fidelidad', icon: Palette, desc: 'Diseño, sellos y premios' },
    { id: 'REGISTER_SALE', label: 'Registrar Venta', icon: Receipt, desc: 'Cobro y facturación en caja' },
    { id: 'PENDING_REQUESTS', label: 'Solicitudes QR', icon: Clock, badge: pendingRedemptionsForStore.length, desc: 'Aprobación de sellos en vivo' },
    { id: 'PROMOTIONS', label: 'Promociones Push', icon: Megaphone, badge: clientsWithStoreCard.length > 0 ? `${clientsWithStoreCard.length}` : null, desc: 'Difusión a clientes fidelizados' },
    // Ocultado temporalmente por solicitud: Catálogo y Precios
    // { id: 'PRODUCTS_CATALOG', label: 'Catálogo & Precios', icon: Package, desc: 'Productos, servicios e IVA', desktopOnly: true },
    { id: 'QR_DISPLAY', label: 'QR de Mostrador', icon: QrCode, desc: 'Display y cartel acrílico' },
    { id: 'SHIFT_SUMMARY', label: 'Cuadre de Turno', icon: BarChart3, desc: 'Facturación e historial', desktopOnly: true },
    { id: 'AI_STRATEGIST', label: 'Estratega IA', icon: Sparkles, badge: 'IA', desc: 'Análisis y marketing DeepSeek' },
    {
      id: 'MEMBERSHIP',
      label: 'Estado de Cuenta',
      icon: CreditCard,
      badge: isSubscriptionBlocked
        ? 'Corte Requerido'
        : (storeSubDetails?.commissionOwedUsd > 0 ? `$${storeSubDetails.commissionOwedUsd.toFixed(2)}` : null),
      desc: 'Comisiones por canjes y pagos'
    },
    { id: 'HELP_LEGAL', label: 'Información & Ayuda', icon: HelpCircle, desc: 'Cómo funciona, % y términos' }
  ];

  return (
    <div className="pos-terminal-container">
      {/* =========================================================================
          ÁREA POS MÓVIL (MODO MOSTRADOR SIMPLIFICADO & ULTRA INTUITIVO)
          Diseñado exclusivamente para teléfonos móviles y atención en mostrador:
          1) Mostrar QR de Mostrador al cliente
          2) Recibir y aprobar solicitudes de sellos y canjes en tiempo real
          ========================================================================= */}
      {isMobilePosMode ? (
        <div className="pos-mobile-workstation" style={{
          width: '100%',
          minHeight: '100vh',
          minHeight: '100dvh',
          background: '#F8FAFC',
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
          paddingBottom: '30px'
        }}>
          {/* Top Sticky Bar */}
          <header style={{
            position: 'sticky',
            top: 0,
            zIndex: 30,
            background: '#FFFFFF',
            borderBottom: '1px solid var(--border-subtle, #EDE2D5)',
            padding: '10px 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            boxShadow: '0 2px 10px rgba(0,0,0,0.03)'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
              <StoreLogoBadge store={currentStoreObj || safeStore} size={38} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <h2 style={{
                    fontSize: '0.98rem',
                    fontWeight: 800,
                    color: 'var(--text-main, #1C1917)',
                    margin: 0,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis'
                  }}>
                    {safeStore.name}
                  </h2>
                  <span style={{
                    background: 'linear-gradient(135deg, #70092B 0%, #8E153D 100%)',
                    color: '#FFFFFF',
                    borderRadius: '9999px',
                    padding: '1px 7px',
                    fontSize: '0.62rem',
                    fontWeight: 900,
                    flexShrink: 0
                  }}>
                    POS Móvil
                  </span>
                </div>
                <div style={{ fontSize: '0.72rem', color: 'var(--text-muted, #78716C)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {safeStore.city || 'Sede'} • {cashierDisplayName}
                </div>
              </div>
            </div>

            {/* Botón Salir a Panel Completo */}
            <button
              type="button"
              onClick={() => {
                setIsMobilePosMode(false);
                try { localStorage.setItem('fidely_pos_mobile_mode', 'false'); } catch (e) { }
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 12px',
                borderRadius: '9999px',
                background: '#F8FAFC',
                color: 'var(--c-primary, #70092B)',
                border: '1.5px solid rgba(156, 56, 42, 0.25)',
                fontWeight: 800,
                fontSize: '0.74rem',
                cursor: 'pointer',
                flexShrink: 0,
                boxShadow: '0 1px 4px rgba(0,0,0,0.04)'
              }}
              title="Volver a la vista completa de escritorio con todos los módulos"
            >
              <span>🖥️ Panel Completo</span>
            </button>
          </header>

          {/* Banner de Membresía en Modo Móvil */}
          {isSubscriptionBlocked && (
            <div style={{
              margin: '10px 14px 0',
              padding: '10px 14px',
              borderRadius: '12px',
              background: '#FFFBEB',
              border: '1px solid #FCD34D',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px'
            }}>
              <div style={{ fontSize: '0.74rem', color: '#92400E', fontWeight: 700 }}>
                ⚠️ Modo Demostración: Requiere membresía para aprobar sellos.
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsMobilePosMode(false);
                  setActiveTab('MEMBERSHIP');
                }}
                style={{
                  padding: '6px 12px',
                  borderRadius: '8px',
                  background: 'linear-gradient(135deg, #70092B 0%, #8E153D 100%)',
                  color: '#FFFFFF',
                  border: 'none',
                  fontSize: '0.72rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                Activar $5
              </button>
            </div>
          )}

          {/* COMUNICADO OFICIAL DE ADMINISTRACIÓN (MÓVIL) */}
          {activeAdminAlert && (
            <div style={{ padding: '10px 14px 0', maxWidth: '560px', width: '100%', margin: '0 auto', boxSizing: 'border-box' }}>
              <div style={{
                background: 'linear-gradient(135deg, rgba(112, 9, 43, 0.08) 0%, rgba(184, 93, 67, 0.12) 100%)',
                border: '1.5px solid var(--c-primary, #70092B)',
                borderRadius: '14px',
                padding: '12px 14px',
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: '10px',
                boxShadow: '0 2px 8px rgba(112, 9, 43, 0.06)'
              }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', minWidth: 0, flex: 1 }}>
                  <div style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '8px',
                    background: 'var(--c-primary, #70092B)',
                    color: '#FFFFFF',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0
                  }}>
                    <Megaphone size={16} />
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: '0.62rem', fontWeight: 800, color: 'var(--c-primary, #70092B)', textTransform: 'uppercase' }}>
                      📢 Comunicado de Administración
                    </div>
                    <div style={{ fontSize: '0.86rem', fontWeight: 800, color: 'var(--text-main)', margin: '2px 0' }}>
                      {activeAdminAlert.title}
                    </div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-main)', lineHeight: 1.4 }}>
                      {activeAdminAlert.body}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDismissAdminAlert(activeAdminAlert.id)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: '2px' }}
                  title="Cerrar comunicado"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
          )}

          {/* Selector de Pestañas Móviles (Grandes y Táctiles) */}
          <div style={{ padding: '12px 14px 6px', maxWidth: '560px', width: '100%', margin: '0 auto', boxSizing: 'border-box' }}>
            <div style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '6px',
              background: '#FFFFFF',
              padding: '5px',
              borderRadius: '16px',
              border: '1px solid var(--border-subtle, #EDE2D5)',
              boxShadow: '0 2px 8px rgba(0,0,0,0.04)'
            }}>
              <button
                type="button"
                onClick={() => setMobilePosTab('QR')}
                style={{
                  padding: '11px 8px',
                  borderRadius: '12px',
                  border: 'none',
                  background: mobilePosTab === 'QR' ? 'linear-gradient(135deg, #70092B 0%, #8E153D 100%)' : 'transparent',
                  color: mobilePosTab === 'QR' ? '#FFFFFF' : '#475569',
                  fontWeight: 800,
                  fontSize: '0.86rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  cursor: 'pointer',
                  boxShadow: mobilePosTab === 'QR' ? '0 3px 10px rgba(112, 9, 43, 0.28)' : 'none',
                  transition: 'all 0.2s ease'
                }}
              >
                <QrCode size={18} />
                <span>Mostrar QR</span>
              </button>

              <button
                type="button"
                onClick={() => setMobilePosTab('REQUESTS')}
                style={{
                  padding: '11px 8px',
                  borderRadius: '12px',
                  border: 'none',
                  background: mobilePosTab === 'REQUESTS' ? 'linear-gradient(135deg, #70092B 0%, #8E153D 100%)' : 'transparent',
                  color: mobilePosTab === 'REQUESTS' ? '#FFFFFF' : '#475569',
                  fontWeight: 800,
                  fontSize: '0.86rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  cursor: 'pointer',
                  position: 'relative',
                  boxShadow: mobilePosTab === 'REQUESTS' ? '0 3px 10px rgba(112, 9, 43, 0.28)' : 'none',
                  transition: 'all 0.2s ease'
                }}
              >
                <Bell size={18} />
                <span>Solicitudes</span>
                {pendingRedemptionsForStore.length > 0 && (
                  <span style={{
                    background: '#EF4444',
                    color: '#FFFFFF',
                    borderRadius: '9999px',
                    padding: '1px 7px',
                    fontSize: '0.68rem',
                    fontWeight: 900,
                    marginLeft: '2px',
                    boxShadow: '0 0 6px rgba(239, 68, 68, 0.6)'
                  }}>
                    {pendingRedemptionsForStore.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Contenido Principal de POS Móvil */}
          <main style={{ padding: '8px 14px 20px', maxWidth: '560px', width: '100%', margin: '0 auto', boxSizing: 'border-box', flex: 1 }}>

            {/* TAB 1: MOSTRAR QR DE MOSTRADOR */}
            {mobilePosTab === 'QR' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{
                  background: '#FFFFFF',
                  borderRadius: '24px',
                  padding: '24px 18px',
                  textAlign: 'center',
                  border: '1.5px solid var(--border-subtle, #EDE2D5)',
                  boxShadow: '0 4px 20px rgba(0,0,0,0.05)'
                }}>
                  {/* Encabezado con Mascota Fidely Amigable (Alejada del QR para escaneo perfecto) */}
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '12px',
                    marginBottom: '14px'
                  }}>
                    <img
                      src="/fidely_mascot.png"
                      alt="Mascota Fidely"
                      style={{
                        width: '62px',
                        height: 'auto',
                        filter: 'drop-shadow(0 4px 10px rgba(0,0,0,0.14))'
                      }}
                    />
                    <div style={{ textAlign: 'left' }}>
                      <div style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '3px 10px',
                        borderRadius: '9999px',
                        background: 'var(--c-secondary-soft, #F8FAFC)',
                        color: 'var(--c-primary, #70092B)',
                        fontWeight: 800,
                        fontSize: '0.72rem'
                      }}>
                        <Store size={13} />
                        <span>Mostrador • {safeStore.name}</span>
                      </div>
                      <h3 style={{ fontSize: '1.15rem', fontWeight: 900, color: 'var(--text-main, #1C1917)', margin: '4px 0 0' }}>
                        QR Oficial para Clientes
                      </h3>
                    </div>
                  </div>

                  <p style={{ fontSize: '0.82rem', color: 'var(--text-muted, #78716C)', margin: '0 auto 16px', maxWidth: '340px', lineHeight: 1.45 }}>
                    Muestra este código al cliente para que lo escanee desde su celular. Podrá sumar sellos o solicitar canjes de premios al instante.
                  </p>

                  {/* Visual QR Code Display (100% Despejado, sin elementos superpuestos) */}
                  <div style={{ display: 'inline-block', margin: '0 auto 14px' }}>
                    <div style={{
                      background: '#FFFFFF',
                      padding: '16px',
                      borderRadius: '22px',
                      border: '2.5px solid rgba(112, 9, 43, 0.25)',
                      boxShadow: '0 8px 26px rgba(112, 9, 43, 0.1)'
                    }}>
                      <QRCodeDisplay
                        value={counterQrUrl}
                        size={210}
                        darkColor="#70092B"
                        lightColor="#FFFFFF"
                      />
                      <div style={{ marginTop: '10px', fontSize: '0.75rem', fontWeight: 900, color: '#70092B', letterSpacing: '0.06em' }}>
                        ESCANEAME EN CAJA
                      </div>
                    </div>
                  </div>

                  {/* Botones de Acción Rápida & Impresión */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', maxWidth: '380px', margin: '0 auto 12px' }}>
                    <button
                      type="button"
                      onClick={() => setShowPrintStandModal(true)}
                      style={{
                        gridColumn: 'span 2',
                        padding: '10px 14px',
                        borderRadius: '12px',
                        background: 'linear-gradient(135deg, #70092B 0%, #8E153D 100%)',
                        color: '#FFFFFF',
                        border: 'none',
                        fontWeight: 800,
                        fontSize: '0.82rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        cursor: 'pointer',
                        boxShadow: '0 2px 8px rgba(112, 9, 43, 0.25)'
                      }}
                      title="Ver e imprimir afiche/hablador para colocar en caja"
                    >
                      <Printer size={16} />
                      <span>🖨️ Imprimir Cartel / Hablador para Caja</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsQrFullScreen(true)}
                      style={{
                        padding: '9px 12px',
                        borderRadius: '12px',
                        background: '#F8FAFC',
                        color: 'var(--text-main, #1C1917)',
                        border: '1px solid var(--border-subtle, #EDE2D5)',
                        fontWeight: 700,
                        fontSize: '0.78rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        cursor: 'pointer'
                      }}
                    >
                      <Maximize2 size={14} />
                      <span>Pantalla Completa</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(counterQrUrl);
                        onNotify('¡Enlace de mostrador copiado al portapapeles!', 'success');
                      }}
                      style={{
                        padding: '9px 12px',
                        borderRadius: '12px',
                        background: '#F8FAFC',
                        color: 'var(--text-main, #1C1917)',
                        border: '1px solid var(--border-subtle, #EDE2D5)',
                        fontWeight: 700,
                        fontSize: '0.78rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        cursor: 'pointer'
                      }}
                    >
                      <Copy size={14} />
                      <span>Copiar Link</span>
                    </button>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'center' }}>
                    <button
                      type="button"
                      onClick={() => window.open(counterQrUrl, '_blank')}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--c-primary, #70092B)',
                        fontSize: '0.74rem',
                        fontWeight: 700,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        cursor: 'pointer',
                        textDecoration: 'underline'
                      }}
                    >
                      <ExternalLink size={12} />
                      <span>Probar vista del cliente en otra pestaña</span>
                    </button>
                  </div>
                </div>

                {/* Info Card de Funcionamiento */}
                <div style={{
                  background: 'linear-gradient(135deg, #EFF6FF 0%, #DBEAFE 100%)',
                  borderRadius: '18px',
                  padding: '14px 16px',
                  border: '1px solid #BFDBFE',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '12px'
                }}>
                  <div style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '50%',
                    background: '#2563EB',
                    color: '#FFFFFF',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0
                  }}>
                    <BellRing size={16} />
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#1E3A8A', lineHeight: 1.45 }}>
                    <strong>¿Qué sucede al escanear?</strong><br />
                    En cuanto tu cliente apunte su cámara a este código, sonará un timbre y su solicitud de <strong>+1 Sello</strong> o <strong>Canje</strong> aparecerá en la pestaña de <strong>Solicitudes</strong> para que la apruebes con un toque.
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: RECIBIR Y APROBAR SOLICITUDES EN TIEMPO REAL */}
            {mobilePosTab === 'REQUESTS' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {pendingRedemptionsForStore.length === 0 ? (
                  /* Estado Vacío / Esperando Escaneos */
                  <div style={{
                    background: '#FFFFFF',
                    borderRadius: '24px',
                    padding: '36px 20px',
                    textAlign: 'center',
                    border: '1.5px solid var(--border-subtle, #EDE2D5)',
                    boxShadow: '0 4px 20px rgba(0,0,0,0.04)'
                  }}>
                    <div style={{
                      width: '64px',
                      height: '64px',
                      borderRadius: '50%',
                      background: 'rgba(112, 9, 43, 0.08)',
                      color: 'var(--c-primary, #70092B)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      margin: '0 auto 16px'
                    }}>
                      <Clock size={32} />
                    </div>

                    <h3 style={{ fontSize: '1.18rem', fontWeight: 900, color: 'var(--text-main, #1C1917)', margin: '0 0 6px' }}>
                      Esperando clientes en mostrador...
                    </h3>
                    <p style={{ fontSize: '0.82rem', color: 'var(--text-muted, #78716C)', margin: '0 auto 20px', maxWidth: '340px', lineHeight: 1.45 }}>
                      Muestra tu código QR en caja. En cuanto un cliente lo escanee con su teléfono, escucharás una alerta sonora y aparecerá aquí su solicitud para aprobarla de inmediato.
                    </p>

                    <button
                      type="button"
                      onClick={() => setMobilePosTab('QR')}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '7px',
                        padding: '11px 22px',
                        borderRadius: '9999px',
                        background: 'linear-gradient(135deg, #70092B 0%, #8E153D 100%)',
                        color: '#FFFFFF',
                        border: 'none',
                        fontWeight: 800,
                        fontSize: '0.84rem',
                        cursor: 'pointer',
                        boxShadow: '0 3px 12px rgba(112, 9, 43, 0.28)'
                      }}
                    >
                      <QrCode size={16} />
                      <span>Mostrar QR al Cliente →</span>
                    </button>
                  </div>
                ) : (
                  /* Lista de Solicitudes Pendientes */
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      background: '#FEF3C7',
                      border: '1.5px solid #FCD34D',
                      padding: '10px 14px',
                      borderRadius: '16px'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{
                          background: '#D97706',
                          color: '#FFFFFF',
                          borderRadius: '9999px',
                          padding: '2px 8px',
                          fontSize: '0.72rem',
                          fontWeight: 900
                        }}>
                          {pendingRedemptionsForStore.length}
                        </span>
                        <span style={{ fontWeight: 800, fontSize: '0.84rem', color: '#92400E' }}>
                          Esperando tu aprobación en caja:
                        </span>
                      </div>
                      <span style={{ fontSize: '0.70rem', color: '#B45309', fontWeight: 700 }}>
                        En Vivo 🟢
                      </span>
                    </div>

                    {pendingRedemptionsForStore.map(req => {
                      const reqClient = clients.find(c =>
                        c.id === req.clientId ||
                        (c.cedula && req.clientDocId && String(c.cedula).trim() === String(req.clientDocId).trim())
                      );
                      const clientCard = (reqClient?.loyaltyCards || []).find(c => isMatchStore(c.storeId, safeStore.id, c.storeName, safeStore.name));
                      const currentStamps = clientCard ? Number(clientCard.currentStamps || 0) : Number(req.currentStamps || 0);
                      const targetStamps = clientCard ? Number(clientCard.stampsTarget || safeStore.stampsTarget || 6) : Number(req.stampsTarget || safeStore.stampsTarget || 6);
                      const isRewardClaim = req.type === 'STAMP_REWARD_CLAIM' ||
                        req.isRewardClaim === true ||
                        req.claimType === 'REWARD' ||
                        (Boolean(req.rewardTitle) && !req.rewardTitle.includes('+1 Sello') && req.isStampRequest !== true && req.type !== 'STAMP_REQUEST');
                      const isStamp = !isRewardClaim && (req.type === 'STAMP_REQUEST' || req.isStampRequest === true || req.rewardTitle?.includes('+1 Sello'));

                      return (
                        <div
                          key={req.id}
                          style={{
                            background: isRewardClaim ? '#F0FDF4' : '#FFFFFF',
                            borderRadius: '20px',
                            padding: '18px 16px',
                            border: isRewardClaim ? '2px solid #22C55E' : '1.5px solid var(--border-subtle, #EDE2D5)',
                            boxShadow: '0 4px 16px rgba(0,0,0,0.05)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '12px'
                          }}
                        >
                          {/* Client Header Info */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                            <div style={{
                              width: '46px',
                              height: '46px',
                              borderRadius: '50%',
                              background: isRewardClaim
                                ? 'linear-gradient(135deg, #16A34A 0%, #15803D 100%)'
                                : 'linear-gradient(135deg, #70092B 0%, #70092B 100%)',
                              color: '#FFFFFF',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontWeight: 900,
                              fontSize: isRewardClaim ? '1.4rem' : '1.05rem',
                              flexShrink: 0,
                              boxShadow: '0 2px 8px rgba(0,0,0,0.1)'
                            }}>
                              {isRewardClaim ? '🎁' : (req.clientName?.slice(0, 2).toUpperCase() || 'CL')}
                            </div>

                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                <strong style={{ fontSize: '0.96rem', color: 'var(--text-main, #1C1917)' }}>
                                  {req.clientName}
                                </strong>
                                {req.clientDocId && (
                                  <span style={{
                                    background: 'var(--c-secondary-soft, #F8FAFC)',
                                    color: 'var(--c-primary, #70092B)',
                                    fontSize: '0.70rem',
                                    fontWeight: 800,
                                    padding: '1px 6px',
                                    borderRadius: '6px'
                                  }}>
                                    C.I: {req.clientDocId}
                                  </span>
                                )}
                              </div>
                              <div style={{ fontSize: '0.70rem', color: 'var(--text-dim, #A8A29E)', marginTop: '2px' }}>
                                {req.dateGenerated || req.date || 'Hace un momento'}
                              </div>
                            </div>
                          </div>

                          {/* Request Details: Stamp vs Reward */}
                          {isRewardClaim ? (
                            <div style={{
                              background: '#DCFCE7',
                              borderRadius: '12px',
                              padding: '10px 12px',
                              border: '1px solid #86EFAC'
                            }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.92rem', fontWeight: 900, color: '#166534' }}>
                                <span>🎁 Premio Solicitado:</span>
                                <span>{req.rewardTitle}</span>
                              </div>
                              <div style={{ fontSize: '0.76rem', color: '#15803D', marginTop: '3px' }}>
                                Costo: <strong>{req.stampsCost || targetStamps} sellos</strong> • Acumulados: <strong>{currentStamps} sellos</strong>
                              </div>
                              <div style={{ fontSize: '0.74rem', color: '#166534', fontWeight: 800, marginTop: '4px' }}>
                                👉 Al presionar Aprobar, entrégale el premio físico al cliente.
                              </div>
                            </div>
                          ) : (
                            <div style={{
                              background: '#F8FAFC',
                              borderRadius: '12px',
                              padding: '10px 12px',
                              border: '1px solid var(--border-subtle, #EDE2D5)'
                            }}>
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                <div style={{ fontSize: '0.86rem', fontWeight: 800, color: 'var(--c-primary, #70092B)' }}>
                                  📍 Solicitud de +1 Sello Digital
                                </div>
                                <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#92400E' }}>
                                  {currentStamps} de {targetStamps} sellos
                                </div>
                              </div>

                              {/* Stamp Dots */}
                              <div style={{ display: 'flex', gap: '5px', marginTop: '8px' }}>
                                {Array.from({ length: targetStamps }).map((_, sIdx) => {
                                  const isFilled = sIdx < currentStamps;
                                  const isNext = sIdx === currentStamps;
                                  return (
                                    <div
                                      key={sIdx}
                                      style={{
                                        width: '24px',
                                        height: '24px',
                                        borderRadius: '50%',
                                        background: isFilled ? 'var(--c-primary, #70092B)' : isNext ? '#FEF3C7' : '#F3F4F6',
                                        border: isNext ? '2px dashed #F59E0B' : '1px solid #E5E7EB',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        fontSize: '11px',
                                        color: isFilled ? '#FFF' : '#92400E',
                                        fontWeight: 800
                                      }}
                                    >
                                      {isFilled ? '✓' : isNext ? '+1' : sIdx + 1}
                                    </div>
                                  );
                                })}
                              </div>

                              {currentStamps + 1 >= targetStamps && (
                                <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#B45309', marginTop: '6px' }}>
                                  🎉 ¡Al aprobar completará su tarjeta y ganará su premio!
                                </div>
                              )}
                            </div>
                          )}

                          {/* Large Touch-friendly Action Buttons */}
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '8px', marginTop: '4px' }}>
                            <button
                              type="button"
                              onClick={() => {
                                if (isRewardClaim) {
                                  handleRejectStampRewardClaim(req);
                                } else if (isStamp) {
                                  handleRejectStampRequest(req);
                                } else {
                                  setSelectedPendingRedemption(req);
                                  setShowRejectForm(true);
                                }
                              }}
                              style={{
                                padding: '12px 10px',
                                borderRadius: '12px',
                                background: '#FFF1F2',
                                color: '#E11D48',
                                border: '1.5px solid #FECDD3',
                                fontWeight: 800,
                                fontSize: '0.82rem',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center'
                              }}
                            >
                              ✕ Rechazar
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                if (isRewardClaim) {
                                  handleApproveStampRewardClaim(req);
                                } else if (isStamp) {
                                  handleApproveStampRequest(req);
                                } else {
                                  handleApprovePendingRedemption(req);
                                }
                              }}
                              style={{
                                padding: '12px 14px',
                                borderRadius: '12px',
                                background: 'linear-gradient(135deg, #16A34A 0%, #15803D 100%)',
                                color: '#FFFFFF',
                                border: 'none',
                                fontWeight: 900,
                                fontSize: '0.88rem',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '6px',
                                boxShadow: '0 3px 12px rgba(22, 163, 74, 0.35)'
                              }}
                            >
                              <CheckCircle2 size={18} />
                              <span>{isRewardClaim ? '🎁 Entregar Premio' : '✓ Aprobar +1 Sello'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </main>

          {/* Quick Floating Footer Utilities */}
          <footer style={{
            position: 'sticky',
            bottom: 0,
            zIndex: 30,
            background: 'rgba(255, 255, 255, 0.95)',
            backdropFilter: 'blur(8px)',
            borderTop: '1px solid var(--border-subtle, #EDE2D5)',
            padding: '8px 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            maxWidth: '560px',
            width: '100%',
            margin: '0 auto',
            boxSizing: 'border-box'
          }}>
            <button
              type="button"
              onClick={() => setShowPosCameraScanner(true)}
              style={{
                flex: 1,
                padding: '9px 12px',
                borderRadius: '12px',
                background: '#F8FAFC',
                color: 'var(--text-main, #1C1917)',
                border: '1px solid var(--border-subtle, #EDE2D5)',
                fontWeight: 800,
                fontSize: '0.78rem',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                cursor: 'pointer'
              }}
            >
              <Camera size={15} color="var(--c-primary, #70092B)" />
              <span>Escanear Tarjeta de Cliente</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setIsMobilePosMode(false);
                try { localStorage.setItem('fidely_pos_mobile_mode', 'false'); } catch (e) { }
              }}
              style={{
                padding: '9px 14px',
                borderRadius: '12px',
                background: 'transparent',
                color: 'var(--text-muted, #78716C)',
                border: 'none',
                fontWeight: 700,
                fontSize: '0.76rem',
                cursor: 'pointer',
                whiteSpace: 'nowrap'
              }}
            >
              Salir
            </button>
          </footer>

          {/* MODAL PANTALLA COMPLETA PARA EL CÓDIGO QR */}
          {isQrFullScreen && (
            <div
              onClick={() => setIsQrFullScreen(false)}
              style={{
                position: 'fixed',
                inset: 0,
                zIndex: 99999,
                background: '#0F172A',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '20px',
                boxSizing: 'border-box'
              }}
            >
              <button
                type="button"
                onClick={() => setIsQrFullScreen(false)}
                style={{
                  position: 'absolute',
                  top: '20px',
                  right: '20px',
                  background: 'rgba(255, 255, 255, 0.15)',
                  border: 'none',
                  color: '#FFFFFF',
                  borderRadius: '50%',
                  width: '44px',
                  height: '44px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer'
                }}
              >
                <X size={22} />
              </button>

              <div style={{ textAlign: 'center', marginBottom: '20px' }}>
                <div style={{ color: '#FCD34D', fontSize: '0.80rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  Mostrador Oficial
                </div>
                <h2 style={{ color: '#FFFFFF', fontSize: '1.4rem', fontWeight: 900, margin: '4px 0 0' }}>
                  {safeStore.name}
                </h2>
              </div>

              <div style={{
                background: '#FFFFFF',
                padding: '24px',
                borderRadius: '28px',
                boxShadow: '0 10px 40px rgba(0,0,0,0.5)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center'
              }}>
                <QRCodeDisplay
                  value={counterQrUrl}
                  size={270}
                  darkColor="#080018"
                  lightColor="#FFFFFF"
                />
                <div style={{ marginTop: '12px', fontSize: '0.85rem', fontWeight: 900, color: 'var(--c-primary, #70092B)', letterSpacing: '0.08em' }}>
                  ESCANEAME EN CAJA
                </div>
              </div>

              <div style={{ color: '#94A3B8', fontSize: '0.82rem', marginTop: '22px', textAlign: 'center', maxWidth: '300px' }}>
                Apunta la pantalla hacia el cliente para que escanee con su cámara
              </div>

              <button
                type="button"
                onClick={() => setIsQrFullScreen(false)}
                style={{
                  marginTop: '18px',
                  padding: '8px 18px',
                  borderRadius: '9999px',
                  background: 'rgba(255, 255, 255, 0.12)',
                  color: '#FFFFFF',
                  border: '1px solid rgba(255, 255, 255, 0.25)',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                ✕ Cerrar Pantalla Completa
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Mobile Drawer Backdrop */}
          {isSidebarOpen && (
            <div
              className="pos-sidebar-backdrop"
              onClick={() => setIsSidebarOpen(false)}
            />
          )}

          {/* 1. DEDICATED POS SIDEBAR */}
          <aside className={`pos-sidebar ${isSidebarOpen ? 'is-open' : ''}`}>
            {/* Brand Header */}
            <div className="pos-sidebar-header">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <div style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '10px',
                    background: '#FFFFFF',
                    padding: '4px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    boxShadow: '0 2px 8px rgba(0,0,0,0.2)'
                  }}>
                    <img src="/fidely.png" alt="fidely" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                      <span style={{ fontFamily: 'var(--font-heading)', fontSize: '1.15rem', fontWeight: 800, letterSpacing: '-0.02em', color: '#FFFFFF' }}>
                        fidely
                      </span>
                      <span style={{
                        fontSize: '0.58rem',
                        fontWeight: 800,
                        background: '#F5B700',
                        color: '#3B0416',
                        padding: '1px 6px',
                        borderRadius: '999px',
                        letterSpacing: '0.04em'
                      }}>
                        POS
                      </span>
                    </div>
                    <div style={{ fontSize: '0.64rem', color: 'rgba(254, 243, 199, 0.78)', fontWeight: 600 }}>
                      Terminal de Punto de Venta
                    </div>
                  </div>
                </div>

                {/* Botón para cerrar sidebar en móvil */}
                <button
                  type="button"
                  className="pos-sidebar-close-btn"
                  onClick={() => setIsSidebarOpen(false)}
                  aria-label="Cerrar Menú"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Active Store Chip (Compacto estilo Avícola-Coste) */}
            <div className="pos-sidebar-store-card">
              <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
                <StoreLogoBadge store={currentStoreObj} size={34} showCategoryBadge={false} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 800, fontSize: '0.84rem', color: '#FFFFFF', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', lineHeight: 1.2 }}>
                    {currentStoreObj.name}
                  </div>
                  <div style={{ fontSize: '0.66rem', color: 'rgba(255, 255, 255, 0.72)', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {currentStoreObj.city || 'Caracas'} • {currentStoreObj.category || 'Comercio'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowStoreProfileModal(true);
                    setIsSidebarOpen(false);
                  }}
                  style={{
                    background: 'rgba(255,255,255,0.12)',
                    border: '1px solid rgba(255,255,255,0.18)',
                    color: '#FDE68A',
                    borderRadius: '9999px',
                    padding: '3px 9px',
                    fontSize: '0.64rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    flexShrink: 0
                  }}
                  title="Editar perfil, logo y tarjeta de sellos"
                >
                  Editar
                </button>
              </div>
            </div>

            {/* Navigation Items (1 línea limpia estilo Avícola-Coste) */}
            <nav className="pos-sidebar-nav">
              <div style={{ fontSize: '0.62rem', fontWeight: 700, color: 'rgba(255, 255, 255, 0.48)', textTransform: 'uppercase', letterSpacing: '0.06em', padding: '4px 10px 4px' }}>
                Menú
              </div>
              {navModules.map(mod => {
                const Icon = mod.icon;
                const isActive = activeTab === mod.id;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    className={`pos-nav-btn ${isActive ? 'is-active' : ''} ${mod.desktopOnly ? 'hide-on-mobile' : ''}`}
                    onClick={() => {
                      if (mod.id === 'MOBILE_POS') {
                        setIsMobilePosMode(true);
                        try { localStorage.setItem('fidely_pos_mobile_mode', 'true'); } catch (e) { }
                        setIsSidebarOpen(false);
                        return;
                      }
                      setActiveTab(mod.id);
                      setIsSidebarOpen(false);
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '11px', flex: 1, minWidth: 0 }}>
                      <Icon
                        size={17}
                        strokeWidth={isActive ? 2.3 : 1.8}
                        color={isActive ? '#3B0416' : 'rgba(255, 255, 255, 0.78)'}
                        style={{ flexShrink: 0 }}
                      />
                      <span className="pos-nav-title">{mod.label}</span>
                    </div>

                    {Boolean(mod.badge) && (
                      <span
                        className="pos-nav-badge"
                        style={{
                          background: isActive ? '#3B0416' : 'rgba(245, 183, 0, 0.22)',
                          color: isActive ? '#F5B700' : '#FDE68A',
                          fontSize: '0.64rem',
                          fontWeight: 800,
                          padding: '2px 7px',
                          borderRadius: '9999px'
                        }}
                      >
                        {mod.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Sidebar Footer: Pay-per-redemption status, BCV Rate & Cashier Shift */}
            <div className="pos-sidebar-footer">
              {(() => {
                const sub = getStoreSubscriptionDetails(currentStoreObj, config, dolarRateInfo);
                const isBlocked = Boolean(sub.isBlocked);
                const owed = Number(sub.commissionOwedUsd || 0);
                const ratePct = Number(sub.commissionPercent ?? 4);

                return (
                  <div
                    onClick={() => setActiveTab('MEMBERSHIP')}
                    style={{
                      background: isBlocked ? 'rgba(239, 68, 68, 0.18)' : 'rgba(255, 255, 255, 0.10)',
                      border: `1px solid ${isBlocked ? 'rgba(252, 165, 165, 0.5)' : 'rgba(255, 255, 255, 0.16)'}`,
                      borderRadius: '12px',
                      padding: '7px 10px',
                      marginBottom: '6px',
                      cursor: 'pointer'
                    }}
                    title="Ver estado de cuenta y liquidaciones por canje"
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{
                        fontSize: '0.60rem',
                        fontWeight: 800,
                        textTransform: 'uppercase',
                        letterSpacing: '0.04em',
                        color: isBlocked ? '#FECACA' : '#FDE68A'
                      }}>
                        {isBlocked ? 'Corte Requerido' : 'Sin Mensualidad'}
                      </span>
                      <span style={{ fontSize: '0.68rem', fontWeight: 800, color: '#FFFFFF' }}>
                        {ratePct}% / canje
                      </span>
                    </div>
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#FFFFFF', marginTop: '2px' }}>
                      {owed > 0 ? `Saldo acumulado: $${owed.toFixed(2)}` : 'Al día • $0 por pagar'}
                    </div>
                  </div>
                );
              })()}

              {/* Exchange Rate Card (Compact single-line) */}
              <div className="pos-rate-box" style={{ padding: '4px 8px', marginBottom: '4px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.62rem', color: 'rgba(255, 255, 255, 0.78)', fontWeight: 700 }}>
                    Tasa Oficial BCV:
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <span style={{ fontSize: '0.74rem', fontWeight: 800, color: '#FFFFFF' }}>
                      {config.vesExchangeRate ? `${config.vesExchangeRate} VES` : 'Calculando...'}
                    </span>
                    {onRefreshDolarRate && (
                      <button
                        type="button"
                        onClick={onRefreshDolarRate}
                        disabled={isFetchingRate}
                        className="pos-rate-refresh-btn"
                        style={{ padding: '2px', cursor: 'pointer', color: '#F5B700' }}
                        title="Actualizar tasa BCV"
                      >
                        <RefreshCw size={11} className={isFetchingRate ? 'spin-animation' : ''} />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Cashier Info Card & Logout */}
              <div className="pos-cashier-card" style={{ padding: '6px 8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                  <div className="pos-cashier-avatar" style={{ width: '28px', height: '28px', fontSize: '0.70rem', flexShrink: 0, background: '#F5B700', color: '#3B0416' }}>
                    {cashierInitials}
                  </div>
                  <div style={{ overflow: 'hidden', minWidth: 0 }}>
                    <div style={{ fontWeight: 800, fontSize: '0.74rem', color: '#FFFFFF', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden', lineHeight: 1.2 }}>
                      {cashierDisplayName}
                    </div>
                    <div style={{ fontSize: '0.62rem', color: '#FDE68A', fontWeight: 700 }}>
                      Cajero en Turno
                    </div>
                  </div>
                </div>

                {onLogout && (
                  <button
                    type="button"
                    onClick={onLogout}
                    className="pos-logout-btn"
                    style={{ width: '28px', height: '28px', flexShrink: 0 }}
                    title="Cerrar turno / Salir del terminal"
                  >
                    <LogOut size={14} />
                  </button>
                )}
              </div>
            </div>
          </aside>

          {/* 2. MAIN TERMINAL WORKSPACE */}
          <div className="pos-main-workspace">
            {/* Workspace Top Header Bar */}
            <header className="pos-topbar">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                <button
                  type="button"
                  className="pos-mobile-menu-trigger"
                  onClick={() => setIsSidebarOpen(true)}
                  aria-label="Abrir Menú de Terminal"
                >
                  <Menu size={20} />
                </button>

                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {safeStore.name} • {safeStore.city || 'Sede'}
                  </div>
                  <h1 className="pos-topbar-title" style={{ fontSize: '1.20rem', fontWeight: 800, color: 'var(--text-main)', margin: 0, lineHeight: 1.2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {navModules.find(m => m.id === activeTab)?.label || 'Terminal POS'}
                  </h1>
                </div>
              </div>

              {/* Right Fast Action Buttons (Estilo Avícola-Coste: 1 pill primario + círculos blancos) */}
              <div className="pos-topbar-actions" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                <button
                  type="button"
                  onClick={() => setShowPosCameraScanner(true)}
                  className="btn btn-primary btn-sm hide-on-mobile"
                  title="Escanear tarjeta QR del cliente con cámara"
                >
                  <Camera size={14} />
                  <span>Escanear QR</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('QR_DISPLAY')}
                  className="topbar-circle-btn hide-on-mobile"
                  title="Ver código QR de mostrador"
                >
                  <QrCode size={17} color={activeTab === 'QR_DISPLAY' ? '#70092B' : '#2A0814'} />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsMobilePosMode(true);
                    try { localStorage.setItem('fidely_pos_mobile_mode', 'true'); } catch (e) { }
                  }}
                  className="topbar-circle-btn"
                  title="Abrir vista compacta de mostrador para teléfono"
                >
                  <Smartphone size={17} color="#70092B" />
                  {pendingRedemptionsForStore.length > 0 && (
                    <span style={{
                      position: 'absolute',
                      top: '-3px',
                      right: '-3px',
                      background: '#EF4444',
                      color: '#FFFFFF',
                      borderRadius: '9999px',
                      padding: '1px 5px',
                      fontSize: '0.60rem',
                      fontWeight: 900,
                      border: '1.5px solid #FFFFFF'
                    }}>
                      {pendingRedemptionsForStore.length}
                    </span>
                  )}
                </button>
              </div>
            </header>

            {/* Workspace Body Area */}
            <div className="pos-workspace-content">

              {/* COMUNICADO OFICIAL DE ADMINISTRACIÓN (DESKTOP / WEB POS) */}
              {activeAdminAlert && (
                <div style={{
                  background: 'linear-gradient(135deg, rgba(112, 9, 43, 0.08) 0%, rgba(184, 93, 67, 0.12) 100%)',
                  border: '1.5px solid var(--c-primary, #70092B)',
                  borderRadius: '16px',
                  padding: '16px 20px',
                  marginBottom: '20px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: '14px',
                  boxShadow: '0 4px 16px rgba(112, 9, 43, 0.08)',
                  animation: 'posFadeInBackdrop 0.25s ease-out'
                }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', minWidth: 0, flex: 1 }}>
                    <div style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: '10px',
                      background: 'var(--c-primary, #70092B)',
                      color: '#FFFFFF',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0
                    }}>
                      <Megaphone size={20} />
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{
                          fontSize: '0.68rem',
                          fontWeight: 800,
                          textTransform: 'uppercase',
                          letterSpacing: '0.5px',
                          color: 'var(--c-primary, #70092B)',
                          background: '#FFFFFF',
                          padding: '2px 8px',
                          borderRadius: '9999px',
                          border: '1px solid var(--c-primary)'
                        }}>
                          📢 Comunicado Oficial de Administración
                        </span>
                        <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                          {new Date(activeAdminAlert.sentAt || Date.now()).toLocaleString('es-VE')}
                        </span>
                      </div>
                      <h4 style={{ margin: '6px 0 2px', fontSize: '1.05rem', fontWeight: 800, color: 'var(--text-main)' }}>
                        {activeAdminAlert.title}
                      </h4>
                      <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-main)', lineHeight: 1.45 }}>
                        {activeAdminAlert.body}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDismissAdminAlert(activeAdminAlert.id)}
                    style={{
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      color: 'var(--text-muted)',
                      padding: '4px',
                      borderRadius: '6px'
                    }}
                    title="Cerrar comunicado"
                  >
                    <X size={18} />
                  </button>
                </div>
              )}

              {/* CHECKLIST DE PRIMEROS PASOS DEL COMERCIO (ONBOARDING INTERACTIVO) */}
              {showSetupChecklist && !isSubscriptionBlocked && activeTab !== 'MEMBERSHIP' && (
                <div style={{
                  background: '#FFFFFF',
                  border: '1.5px solid #EAE3D9',
                  borderRadius: '18px',
                  padding: '16px 20px',
                  marginBottom: '20px',
                  boxShadow: '0 4px 18px rgba(0,0,0,0.04)',
                  position: 'relative'
                }}>
                  {/* Header con Barra de Progreso y Acciones */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <div style={{
                        width: '38px',
                        height: '38px',
                        borderRadius: '10px',
                        background: completedStepsCount === 3 ? 'linear-gradient(135deg, #10B981 0%, #059669 100%)' : 'linear-gradient(135deg, var(--c-primary) 0%, #70092B 100%)',
                        color: '#FFFFFF',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontWeight: 900,
                        fontSize: '1.1rem',
                        flexShrink: 0
                      }}>
                        {completedStepsCount === 3 ? '🎉' : '🚀'}
                      </div>
                      <div>
                        <div style={{ fontSize: '0.92rem', fontWeight: 900, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span>Primeros Pasos de tu Tienda</span>
                          <span style={{
                            fontSize: '0.68rem',
                            fontWeight: 800,
                            background: completedStepsCount === 3 ? '#DCFCE7' : 'rgba(222, 139, 118, 0.14)',
                            color: completedStepsCount === 3 ? '#166534' : 'var(--c-primary)',
                            padding: '2px 8px',
                            borderRadius: '9999px',
                            border: `1px solid ${completedStepsCount === 3 ? '#86EFAC' : 'rgba(222, 139, 118, 0.3)'}`
                          }}>
                            {completedStepsCount} de 3 completados
                          </span>
                        </div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                          {storeSubDetails.isInTrial
                            ? `🎁 Tienes ${storeSubDetails.trialDaysRemaining} días de prueba gratuita activa (hasta el ${storeSubDetails.trialEndsAt ? storeSubDetails.trialEndsAt.toLocaleDateString('es-VE') : 'activo'}). Sigue estos 3 pasos para activar a tus clientes:`
                            : 'Sigue estos 3 pasos esenciales para activar la fidelización en tu mostrador:'}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <button
                        type="button"
                        onClick={() => setShowStoreOnboarding(true)}
                        style={{
                          padding: '5px 10px',
                          fontSize: '0.72rem',
                          fontWeight: 700,
                          background: '#F8FAFC',
                          border: '1px solid #EAE3D9',
                          borderRadius: '8px',
                          color: 'var(--text-main)',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px'
                        }}
                        title="Ver guía interactiva de bienvenida"
                      >
                        <span>✨ Ver Guía</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowSetupChecklist(false);
                          try {
                            localStorage.setItem(`fidely_hide_setup_checklist_${currentStoreObj?.id}`, 'true');
                          } catch (e) { }
                        }}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: 'var(--text-muted)',
                          cursor: 'pointer',
                          fontSize: '0.82rem',
                          padding: '4px 8px',
                          borderRadius: '6px'
                        }}
                        title="Ocultar checklist de primeros pasos"
                      >
                        ✕
                      </button>
                    </div>
                  </div>

                  {/* Barra de progreso visual */}
                  <div style={{ height: '6px', background: '#F1F5F9', borderRadius: '9999px', overflow: 'hidden', marginBottom: '14px' }}>
                    <div style={{
                      height: '100%',
                      width: `${(completedStepsCount / 3) * 100}%`,
                      background: completedStepsCount === 3
                        ? 'linear-gradient(90deg, #10B981 0%, #059669 100%)'
                        : 'linear-gradient(90deg, var(--c-primary) 0%, #70092B 100%)',
                      transition: 'width 0.4s ease'
                    }} />
                  </div>

                  {/* 3 Pasos en Grid */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '10px' }}>

                    {/* Paso 1: Configurar Tarjeta */}
                    <div style={{
                      background: isCardConfigured ? '#F0FDF4' : '#F8FAFC',
                      border: `1.5px solid ${isCardConfigured ? '#BBF7D0' : '#EAE3D9'}`,
                      borderRadius: '12px',
                      padding: '12px 14px',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: '8px'
                    }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '3px' }}>
                          <span style={{ fontSize: '0.68rem', fontWeight: 800, color: isCardConfigured ? '#166534' : 'var(--text-muted)' }}>
                            PASO 1
                          </span>
                          {isCardConfigured ? (
                            <span style={{ fontSize: '0.68rem', fontWeight: 800, color: '#166534' }}>
                              ✓ Listo
                            </span>
                          ) : (
                            <span style={{ fontSize: '0.68rem', fontWeight: 800, color: '#D97706' }}>
                              Pendiente
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--text-main)', lineHeight: 1.25 }}>
                          Personaliza tu Tarjeta
                        </div>
                        <div style={{ fontSize: '0.70rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                          Colores de marca, ícono del sello y meta de visitas.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowStoreProfileModal(true)}
                        style={{
                          width: '100%',
                          padding: '6px 10px',
                          fontSize: '0.72rem',
                          fontWeight: 800,
                          borderRadius: '8px',
                          border: 'none',
                          background: isCardConfigured ? '#DCFCE7' : 'var(--c-primary)',
                          color: isCardConfigured ? '#166534' : '#FFFFFF',
                          cursor: 'pointer'
                        }}
                      >
                        {isCardConfigured ? 'Editar Tarjeta' : '🎨 Diseñar Tarjeta Ahora'}
                      </button>
                    </div>

                    {/* Paso 2: Imprimir QR */}
                    <div style={{
                      background: hasDownloadedQr ? '#F0FDF4' : '#F8FAFC',
                      border: `1.5px solid ${hasDownloadedQr ? '#BBF7D0' : '#EAE3D9'}`,
                      borderRadius: '12px',
                      padding: '12px 14px',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: '8px'
                    }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '3px' }}>
                          <span style={{ fontSize: '0.68rem', fontWeight: 800, color: hasDownloadedQr ? '#166534' : 'var(--text-muted)' }}>
                            PASO 2
                          </span>
                          {hasDownloadedQr ? (
                            <span style={{ fontSize: '0.68rem', fontWeight: 800, color: '#166534' }}>
                              ✓ Listo
                            </span>
                          ) : (
                            <span style={{ fontSize: '0.68rem', fontWeight: 800, color: '#D97706' }}>
                              Pendiente
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--text-main)', lineHeight: 1.25 }}>
                          Código QR de Mostrador
                        </div>
                        <div style={{ fontSize: '0.70rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                          Exhibe tu QR para que los clientes lo escaneen al pagar.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('QR_DISPLAY');
                          setHasDownloadedQr(true);
                          try {
                            localStorage.setItem(`fidely_qr_printed_${currentStoreObj?.id}`, 'true');
                          } catch (e) { }
                        }}
                        style={{
                          width: '100%',
                          padding: '6px 10px',
                          fontSize: '0.72rem',
                          fontWeight: 800,
                          borderRadius: '8px',
                          border: 'none',
                          background: hasDownloadedQr ? '#DCFCE7' : '#0F766E',
                          color: hasDownloadedQr ? '#166534' : '#FFFFFF',
                          cursor: 'pointer'
                        }}
                      >
                        {hasDownloadedQr ? 'Ver QR Mostrador' : '🖨️ Ver / Imprimir Cartel'}
                      </button>
                    </div>

                    {/* Paso 3: Primera Venta */}
                    <div style={{
                      background: (purchases || []).some(p => p.storeId === currentStoreObj?.id) ? '#F0FDF4' : '#F8FAFC',
                      border: `1.5px solid ${(purchases || []).some(p => p.storeId === currentStoreObj?.id) ? '#BBF7D0' : '#EAE3D9'}`,
                      borderRadius: '12px',
                      padding: '12px 14px',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: '8px'
                    }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '3px' }}>
                          <span style={{ fontSize: '0.68rem', fontWeight: 800, color: (purchases || []).some(p => p.storeId === currentStoreObj?.id) ? '#166534' : 'var(--text-muted)' }}>
                            PASO 3
                          </span>
                          {(purchases || []).some(p => p.storeId === currentStoreObj?.id) ? (
                            <span style={{ fontSize: '0.68rem', fontWeight: 800, color: '#166534' }}>
                              ✓ Listo
                            </span>
                          ) : (
                            <span style={{ fontSize: '0.68rem', fontWeight: 800, color: '#D97706' }}>
                              Pendiente
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--text-main)', lineHeight: 1.25 }}>
                          Emite tu Primer Sello
                        </div>
                        <div style={{ fontSize: '0.70rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                          Haz una prueba cobrando o registrando a un cliente en caja.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('REGISTER_SALE')}
                        style={{
                          width: '100%',
                          padding: '6px 10px',
                          fontSize: '0.72rem',
                          fontWeight: 800,
                          borderRadius: '8px',
                          border: 'none',
                          background: (purchases || []).some(p => p.storeId === currentStoreObj?.id) ? '#DCFCE7' : '#70092B',
                          color: (purchases || []).some(p => p.storeId === currentStoreObj?.id) ? '#166534' : '#FFFFFF',
                          cursor: 'pointer'
                        }}
                      >
                        {(purchases || []).some(p => p.storeId === currentStoreObj?.id) ? 'Ir a Caja POS' : '⚡ Probar Venta en Caja'}
                      </button>
                    </div>

                  </div>
                </div>
              )}

              {/* Barra Rápida de Módulos (Solo móvil/tablet; en desktop ya está la sidebar) */}
              <div className="quick-actions-bar pos-quick-actions-mobile-only">
                <button
                  type="button"
                  className={`quick-action-chip chip-vino ${activeTab === 'CARD_SETUP' ? 'is-active' : ''}`}
                  onClick={() => setActiveTab('CARD_SETUP')}
                >
                  <Palette size={15} />
                  <span>Tarjeta & Sellos</span>
                </button>
                <button
                  type="button"
                  className={`quick-action-chip chip-gold ${activeTab === 'REGISTER_SALE' ? 'is-active' : ''}`}
                  onClick={() => setActiveTab('REGISTER_SALE')}
                >
                  <Receipt size={15} />
                  <span>Registrar Venta</span>
                </button>
                <button
                  type="button"
                  className={`quick-action-chip chip-green ${activeTab === 'PENDING_REQUESTS' ? 'is-active' : ''}`}
                  onClick={() => setActiveTab('PENDING_REQUESTS')}
                >
                  <Clock size={15} />
                  <span>Solicitudes QR {pendingRedemptionsForStore.length > 0 ? `(${pendingRedemptionsForStore.length})` : ''}</span>
                </button>
                <button
                  type="button"
                  className={`quick-action-chip chip-blue ${activeTab === 'PROMOTIONS' ? 'is-active' : ''}`}
                  onClick={() => setActiveTab('PROMOTIONS')}
                >
                  <Megaphone size={15} />
                  <span>Promos Push</span>
                </button>
                <button
                  type="button"
                  className={`quick-action-chip chip-vino ${activeTab === 'AI_STRATEGIST' ? 'is-active' : ''}`}
                  onClick={() => setActiveTab('AI_STRATEGIST')}
                >
                  <Sparkles size={15} />
                  <span>Agente ARP</span>
                </button>
                <button
                  type="button"
                  className={`quick-action-chip chip-gold ${activeTab === 'SHIFT_SUMMARY' ? 'is-active' : ''}`}
                  onClick={() => setActiveTab('SHIFT_SUMMARY')}
                >
                  <BarChart3 size={15} />
                  <span>Cuadre</span>
                </button>
              </div>

              {/* Banner Amigable de Membresía Requerida (Modo No Invasivo) */}
              {isSubscriptionBlocked && activeTab !== 'MEMBERSHIP' && (
                <div style={{
                  background: 'linear-gradient(135deg, #FFFBEB 0%, #FEF3C7 100%)',
                  border: '1.5px solid #FCD34D',
                  borderRadius: '16px',
                  padding: '16px 20px',
                  marginBottom: '20px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '14px',
                  flexWrap: 'wrap',
                  boxShadow: '0 4px 14px rgba(217, 119, 6, 0.08)'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: '240px', flex: 1 }}>
                    <div style={{
                      width: '42px',
                      height: '42px',
                      borderRadius: '12px',
                      background: 'linear-gradient(135deg, #D97706 0%, #B45309 100%)',
                      color: '#FFFFFF',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      boxShadow: '0 3px 8px rgba(180, 83, 9, 0.25)'
                    }}>
                      <CreditCard size={22} />
                    </div>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '2px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.88rem', fontWeight: 900, color: '#92400E' }}>
                          Modo Demostración & Visualización
                        </span>
                        <span style={{
                          fontSize: '0.68rem',
                          fontWeight: 800,
                          background: '#FEE2E2',
                          color: '#991B1B',
                          padding: '2px 8px',
                          borderRadius: '999px',
                          textTransform: 'uppercase'
                        }}>
                          Membresía Requerida
                        </span>
                      </div>
                      <p style={{ fontSize: '0.80rem', color: '#B45309', margin: 0, lineHeight: 1.4 }}>
                        Puedes explorar todas las secciones del panel. Para disfrutar de todas las funciones operativas de <strong>fidely PRO</strong> (emitir sellos, canjear premios de clientes y facturar en caja), adquiere tu membresía de <strong>$5 USD/mes</strong> a tasa oficial BCV.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab('MEMBERSHIP')}
                    style={{
                      padding: '10px 18px',
                      borderRadius: '12px',
                      background: 'linear-gradient(135deg, #70092B 0%, #8E153D 100%)',
                      color: '#FFFFFF',
                      border: 'none',
                      fontWeight: 900,
                      fontSize: '0.82rem',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      boxShadow: '0 4px 12px rgba(112, 9, 43, 0.28)',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    <CreditCard size={16} />
                    <span>Activar Membresía</span>
                    <span>➔</span>
                  </button>
                </div>
              )}

              {/* Banner de Advertencia Obligatoria: Completar Datos Básicos y Logo del Comercio */}
              {(!currentStoreObj?.phone?.trim() || !currentStoreObj?.logo?.trim()) && (
                <div style={{
                  background: 'linear-gradient(135deg, #FFF1F2 0%, #FFE4E6 100%)',
                  border: '2px solid #E11D48',
                  borderRadius: 'var(--radius-md)',
                  padding: '12px 18px',
                  marginBottom: '18px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '12px',
                  boxShadow: '0 4px 14px rgba(225, 29, 72, 0.15)',
                  position: 'relative',
                  zIndex: 10
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: '50%',
                      background: '#E11D48',
                      color: '#FFFFFF',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontWeight: 900,
                      fontSize: '1.1rem',
                      flexShrink: 0
                    }}>
                      ⚠️
                    </div>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: '0.94rem', color: '#9F1239' }}>
                        Datos Obligatorios del Comercio Pendientes
                      </div>
                      <div style={{ fontSize: '0.80rem', color: '#881337', marginTop: '2px' }}>
                        {!currentStoreObj?.phone?.trim() && !currentStoreObj?.logo?.trim()
                          ? 'Es obligatorio registrar el Teléfono de Contacto y subir el Logo Oficial de tu comercio para operar.'
                          : !currentStoreObj?.phone?.trim()
                            ? 'Es obligatorio registrar el Teléfono de Contacto de tu comercio.'
                            : 'Es obligatorio subir el Logo Oficial de tu comercio.'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowStoreProfileModal(true)}
                    className="btn"
                    style={{
                      background: '#E11D48',
                      color: '#FFFFFF',
                      border: 'none',
                      padding: '9px 18px',
                      borderRadius: '10px',
                      fontSize: '0.82rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                      boxShadow: '0 2px 8px rgba(225, 29, 72, 0.3)'
                    }}
                  >
                    Completar Perfil y Logo Ahora →
                  </button>
                </div>
              )}

              {/* Real-time Alert Banner for Pending Counter QR Requests (Siempre arriba en posición prioritaria) */}
              {pendingRedemptionsForStore.length > 0 && (
                <div style={{
                  background: 'linear-gradient(135deg, #FFFBEB 0%, #FEF3C7 100%)',
                  border: '2px solid #F59E0B',
                  borderRadius: 'var(--radius-md)',
                  padding: '14px 18px',
                  marginBottom: '20px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  boxShadow: '0 6px 20px rgba(245, 158, 11, 0.22)',
                  position: 'relative',
                  zIndex: 10
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <div style={{
                        width: '38px',
                        height: '38px',
                        borderRadius: '50%',
                        background: '#F59E0B',
                        color: '#FFFFFF',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontWeight: 800,
                        flexShrink: 0,
                        boxShadow: '0 2px 8px rgba(245, 158, 11, 0.35)'
                      }}>
                        <Bell size={20} />
                      </div>
                      <div>
                        <div style={{ fontWeight: 800, fontSize: '1rem', color: '#92400E' }}>
                          🔔 ¡{pendingRedemptionsForStore.length} Solicitud(es) de Sello / Canje Recibida(s) en Mostrador!
                        </div>
                        <div style={{ fontSize: '0.78rem', color: '#B45309' }}>
                          El cliente escaneó el QR en mostrador de {selectedStore.name}. Puedes aprobar su solicitud al instante:
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setActiveTab('PENDING_REQUESTS')}
                      className="btn btn-outline"
                      style={{ padding: '6px 14px', fontSize: '0.8rem', background: '#FFFFFF', fontWeight: 700 }}
                    >
                      Ver todas ({pendingRedemptionsForStore.length})
                    </button>
                  </div>

                  {/* Quick 1-click Approval Box for the first pending request */}
                  {(() => {
                    const req = pendingRedemptionsForStore[0];
                    const reqClient = clients.find(c =>
                      c.id === req.clientId ||
                      (c.cedula && req.clientDocId && String(c.cedula).trim() === String(req.clientDocId).trim())
                    );
                    const clientCard = (reqClient?.loyaltyCards || []).find(c => isMatchStore(c.storeId, safeStore.id, c.storeName, safeStore.name));
                    const currentStamps = clientCard ? Number(clientCard.currentStamps || 0) : Number(req.currentStamps || 0);
                    const targetStamps = clientCard ? Number(clientCard.stampsTarget || safeStore.stampsTarget || 6) : Number(req.stampsTarget || safeStore.stampsTarget || 6);
                    const isRewardClaim = req.type === 'STAMP_REWARD_CLAIM';
                    const isStamp = req.type === 'STAMP_REQUEST' || (!req.pointsCost && !isRewardClaim);

                    return (
                      <div style={{
                        background: isRewardClaim ? '#F0FDF4' : '#FFFFFF',
                        borderRadius: '14px',
                        border: isRewardClaim ? '2px solid #22C55E' : '1.5px solid #FCD34D',
                        padding: '12px 16px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '12px'
                      }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                          <div style={{
                            width: '42px',
                            height: '42px',
                            borderRadius: '50%',
                            background: isRewardClaim ? '#16A34A' : 'var(--c-primary)',
                            color: '#FFF',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 800,
                            fontSize: '1.15rem'
                          }}>
                            {isRewardClaim ? '🎁' : (req.clientName?.slice(0, 2).toUpperCase() || 'CL')}
                          </div>
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <strong style={{ fontSize: '1rem', color: 'var(--text-main)' }}>{req.clientName}</strong>
                              <span className="badge badge-accent" style={{ fontSize: '0.72rem' }}>Doc: {req.clientDocId}</span>
                              {isRewardClaim && (
                                <span style={{ fontSize: '0.72rem', background: '#DCFCE7', color: '#166534', fontWeight: 800, padding: '2px 8px', borderRadius: '10px' }}>
                                  CANJE DE PREMIO
                                </span>
                              )}
                            </div>
                            {isRewardClaim ? (
                              <div style={{ fontSize: '0.88rem', color: '#15803D', fontWeight: 800, marginTop: '2px' }}>
                                🎁 Premio a entregar: <strong>{req.rewardTitle}</strong> • <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>Requiere {req.stampsCost || targetStamps} sellos (Tiene {currentStamps})</span>
                              </div>
                            ) : isStamp ? (
                              <div style={{ fontSize: '0.86rem', color: '#15803D', fontWeight: 800, marginTop: '2px' }}>
                                📍 Solicitud: +1 Sello Digital • <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>Tiene {currentStamps} de {targetStamps} sellos</span>
                              </div>
                            ) : (
                              <div style={{ fontSize: '0.86rem', color: 'var(--c-primary)', fontWeight: 800, marginTop: '2px' }}>
                                🎁 Canje: {req.rewardTitle}
                              </div>
                            )}
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            onClick={() => {
                              if (isRewardClaim) {
                                handleRejectStampRewardClaim(req);
                              } else if (isStamp) {
                                handleRejectStampRequest(req);
                              } else {
                                setSelectedPendingRedemption(req);
                                setShowRejectForm(true);
                              }
                            }}
                            className="btn btn-outline"
                            style={{ padding: '8px 14px', fontSize: '0.78rem', color: 'var(--c-rose)', borderColor: '#FECDD3' }}
                          >
                            Rechazar
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (isRewardClaim) {
                                handleApproveStampRewardClaim(req);
                              } else if (isStamp) {
                                handleApproveStampRequest(req);
                              } else {
                                handleApprovePendingRedemption(req);
                              }
                            }}
                            className="btn btn-accent"
                            style={{
                              padding: '10px 20px',
                              fontSize: '0.9rem',
                              fontWeight: 800,
                              display: 'flex',
                              alignItems: 'center',
                              gap: '6px',
                              background: isRewardClaim ? '#16A34A' : undefined,
                              borderColor: isRewardClaim ? '#15803D' : undefined,
                              boxShadow: '0 2px 8px rgba(0,0,0,0.1)'
                            }}
                          >
                            <CheckCircle2 size={18} />
                            <span>{isRewardClaim ? '🎁 Entregar Premio' : isStamp ? '✓ Aprobar Sello (+1)' : '✓ Aprobar Canje'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* MODULE 0: ESTUDIO EXCLUSIVO DE TARJETA DIGITAL DE FIDELIDAD */}
              {activeTab === 'CARD_SETUP' && (() => {
                const targetStamps = Math.min(MAX_STAMPS_PER_CARD, Math.max(3, Number(currentStoreObj.stampsTarget) || 6));
                const gridCols = targetStamps <= 6 ? 3 : targetStamps <= 8 ? 4 : targetStamps <= 10 ? 5 : 4;
                const sampleStamped = Math.min(WELCOME_GIFT_STAMPS, targetStamps);

                return (
                <div className="pos-card-setup-container" style={{ display: 'flex', flexDirection: 'column', gap: '20px', maxWidth: '1120px', margin: '0 auto', width: '100%' }}>

                  {/* 1. Hero Banner Vinotinto unificado */}
                  <div className="hero-banner" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px' }}>
                    <div style={{ maxWidth: '640px' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '3px 10px', borderRadius: '999px', background: 'rgba(255,255,255,0.16)', fontSize: '0.7rem', fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', marginBottom: '8px' }}>
                        <Palette size={12} color="#F5B700" />
                        <span>Estudio de Fidelización • {currentStoreObj.name}</span>
                      </div>
                      <h2 style={{ fontSize: '1.35rem', fontWeight: 900, color: '#FFFFFF', margin: '0 0 4px', lineHeight: 1.2 }}>
                        Diseño de tu Tarjeta Digital
                      </h2>
                      <p style={{ fontSize: '0.84rem', color: 'rgba(255,255,255,0.86)', margin: 0, lineHeight: 1.45 }}>
                        Personaliza colores, ícono del sello, meta (máx. {MAX_STAMPS_PER_CARD}) y premio. Tus clientes reciben siempre {WELCOME_GIFT_STAMPS} sellos de regalo al activarla.
                      </p>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => setShowStoreOnboarding(true)}
                        className="btn btn-secondary btn-sm"
                        style={{ background: '#FFFFFF', color: '#2A0814' }}
                        title="Ver o repetir el tour guiado interactivo"
                      >
                        <Sparkles size={15} color="#70092B" />
                        <span>Tour Guiado</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowStoreProfileModal(true)}
                        className="btn btn-sm"
                        style={{ background: '#F5B700', color: '#2A0814', fontWeight: 800, border: 'none' }}
                        title="Abrir el panel para personalizar colores, sellos y premio"
                      >
                        <Palette size={15} color="#2A0814" />
                        <span>Configurar Tarjeta</span>
                      </button>
                    </div>
                  </div>

                  {/* 2. Grid Principal: Vista Previa Realista + Resumen */}
                  <div className="pos-card-setup-grid" style={{ alignItems: 'start' }}>

                    {/* Columna Izquierda: Vista Previa Real de la Tarjeta Digital */}
                    <div className="glass-panel pos-card-setup-preview" style={{ padding: '20px', background: '#FFFFFF', borderRadius: '20px', minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                          <Eye size={16} color="#70092B" />
                          <span style={{ fontSize: '0.84rem', fontWeight: 800, color: 'var(--text-main)' }}>
                            Vista Previa en Vivo
                          </span>
                        </div>
                        <span style={{ fontSize: '0.7rem', background: '#DCFCE7', color: '#15803D', fontWeight: 800, padding: '3px 9px', borderRadius: '999px' }}>
                          Formato Móvil
                        </span>
                      </div>

                      {/* Tarjeta Wallet Realista */}
                      <div style={{
                        maxWidth: '370px',
                        margin: '0 auto',
                        background: (currentStoreObj.cardGradient && isCardConfigured)
                          ? currentStoreObj.cardGradient
                          : (currentStoreObj.cardColor && isCardConfigured
                            ? `linear-gradient(145deg, ${currentStoreObj.cardColor} 0%, #14050B 100%)`
                            : 'linear-gradient(145deg, #70092B 0%, #3B0416 100%)'),
                        color: '#FFFFFF',
                        borderRadius: '20px',
                        padding: '20px 18px 16px',
                        boxShadow: '0 16px 36px -10px rgba(42, 8, 20, 0.45)',
                        position: 'relative',
                        overflow: 'hidden',
                        border: '1px solid rgba(255, 255, 255, 0.16)'
                      }}>
                        {/* Brillo sutil */}
                        <div style={{
                          position: 'absolute',
                          top: '-45px',
                          right: '-45px',
                          width: '150px',
                          height: '150px',
                          borderRadius: '50%',
                          background: 'radial-gradient(circle, rgba(245, 183, 0, 0.18) 0%, transparent 70%)',
                          pointerEvents: 'none'
                        }} />

                        {/* Header de Tarjeta */}
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', marginBottom: '14px', position: 'relative', zIndex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                            <div style={{
                              width: '40px',
                              height: '40px',
                              borderRadius: '11px',
                              background: '#FFFFFF',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              overflow: 'hidden',
                              flexShrink: 0,
                              boxShadow: '0 4px 10px rgba(0,0,0,0.22)'
                            }}>
                              {currentStoreObj.logo ? (
                                <img src={currentStoreObj.logo} alt={currentStoreObj.name} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                              ) : (
                                <StoreLogoBadge store={currentStoreObj} size={34} />
                              )}
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <h4 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 900, color: '#FFFFFF', lineHeight: 1.15, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {currentStoreObj.name}
                              </h4>
                              <span style={{ fontSize: '0.7rem', color: 'rgba(255,255,255,0.78)', fontWeight: 600 }}>
                                {currentStoreObj.category || 'Comercio Aliado'}
                              </span>
                            </div>
                          </div>

                          <span style={{
                            fontSize: '0.6rem',
                            fontWeight: 800,
                            color: '#F5B700',
                            background: 'rgba(0,0,0,0.28)',
                            border: '1px solid rgba(245, 183, 0, 0.35)',
                            padding: '3px 8px',
                            borderRadius: '999px',
                            letterSpacing: '0.06em',
                            textTransform: 'uppercase',
                            flexShrink: 0
                          }}>
                            CARTILLA
                          </span>
                        </div>

                        {/* Barra de progreso */}
                        <div style={{ marginBottom: '12px', position: 'relative', zIndex: 1 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.7rem', marginBottom: '5px' }}>
                            <span style={{ fontWeight: 700, color: 'rgba(255,255,255,0.9)' }}>
                              {sampleStamped} de {targetStamps} sellos
                            </span>
                            <span style={{ fontWeight: 800, color: '#F5B700' }}>
                              +{WELCOME_GIFT_STAMPS} de regalo
                            </span>
                          </div>
                          <div style={{ width: '100%', height: '5px', borderRadius: '99px', background: 'rgba(255,255,255,0.16)', overflow: 'hidden' }}>
                            <div style={{ width: `${Math.round((sampleStamped / targetStamps) * 100)}%`, height: '100%', borderRadius: '99px', background: '#F5B700' }} />
                          </div>
                        </div>

                        {/* Rejilla simétrica de sellos */}
                        <div style={{
                          background: 'rgba(0, 0, 0, 0.28)',
                          border: '1px solid rgba(255, 255, 255, 0.1)',
                          borderRadius: '14px',
                          padding: '14px 12px',
                          marginBottom: '12px',
                          position: 'relative',
                          zIndex: 1
                        }}>
                          <div style={{
                            display: 'grid',
                            gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
                            gap: '10px',
                            justifyItems: 'center'
                          }}>
                            {Array.from({ length: targetStamps }).map((_, idx) => {
                              const isSampleStamped = idx < sampleStamped;
                              const isGoalSlot = idx === targetStamps - 1;
                              return (
                                <div
                                  key={idx}
                                  style={{
                                    width: '100%',
                                    maxWidth: '48px',
                                    aspectRatio: '1/1',
                                    borderRadius: '50%',
                                    background: isSampleStamped
                                      ? 'linear-gradient(135deg, #F5B700 0%, #D97706 100%)'
                                      : isGoalSlot
                                        ? 'rgba(245, 183, 0, 0.16)'
                                        : 'rgba(255, 255, 255, 0.06)',
                                    border: isSampleStamped
                                      ? '2px solid #FEF08A'
                                      : isGoalSlot
                                        ? '1.5px dashed #F5B700'
                                        : '1.5px dashed rgba(255, 255, 255, 0.22)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    boxShadow: isSampleStamped ? '0 0 12px rgba(245, 183, 0, 0.45)' : 'none',
                                    color: isSampleStamped ? '#2A0814' : '#FFFFFF'
                                  }}
                                  title={isGoalSlot ? 'Premio Final' : `Sello #${idx + 1}`}
                                >
                                  {isSampleStamped ? (
                                    renderStampIconHelper(currentStoreObj.stampIcon || currentStoreObj.category, 18, '#2A0814')
                                  ) : isGoalSlot ? (
                                    <Gift size={17} color="#F5B700" />
                                  ) : (
                                    <span style={{ fontSize: '0.74rem', color: 'rgba(255,255,255,0.45)', fontWeight: 700 }}>{idx + 1}</span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        {/* Footer compacto */}
                        <div style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '10px',
                          padding: '9px 12px',
                          borderRadius: '11px',
                          background: 'rgba(0, 0, 0, 0.34)',
                          border: '1px solid rgba(255, 255, 255, 0.08)',
                          position: 'relative',
                          zIndex: 1
                        }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                            <Gift size={15} color="#F5B700" style={{ flexShrink: 0 }} />
                            <span style={{ fontSize: '0.76rem', fontWeight: 700, color: '#FFFFFF', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {currentStoreObj.rewardTitle || 'Premio de Fidelidad'}
                            </span>
                          </div>
                          <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#F5B700', whiteSpace: 'nowrap', flexShrink: 0 }}>
                            Mín. ${storeMinPurchase}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setShowStoreProfileModal(true)}
                        className="btn btn-secondary"
                        style={{ marginTop: '14px', width: '100%' }}
                      >
                        <Palette size={15} color="#70092B" />
                        <span>Personalizar colores, sellos y premio</span>
                      </button>
                    </div>

                    {/* Columna Derecha: 4 Tarjetas Pastel + Transición a Caja */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', minWidth: 0 }}>
                      <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))' }}>
                        <div className="stat stat-vino">
                          <div className="stat-top">
                            <span className="stat-label">1. Identidad de Marca</span>
                            <div className="stat-icon"><Palette size={15} /></div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: '4px 0' }}>
                            <span style={{
                              width: '18px',
                              height: '18px',
                              borderRadius: '50%',
                              background: isCardConfigured ? (currentStoreObj.cardColor || '#70092B') : '#70092B',
                              border: '2px solid #FFFFFF',
                              boxShadow: '0 1px 4px rgba(0,0,0,0.2)',
                              flexShrink: 0
                            }} />
                            <span style={{ fontSize: '0.92rem', fontWeight: 800, color: 'var(--text-main)' }}>
                              {isCardConfigured ? 'Color personalizado' : 'Vinotinto Fidely'}
                            </span>
                          </div>
                          <span className="stat-hint">Colores y logo en el móvil del cliente</span>
                        </div>

                        <div className="stat stat-gold">
                          <div className="stat-top">
                            <span className="stat-label">2. Meta de Sellos</span>
                            <div className="stat-icon"><Award size={15} /></div>
                          </div>
                          <span className="stat-value" style={{ fontSize: '1.35rem' }}>
                            {targetStamps} sellos
                          </span>
                          <span className="stat-hint">
                            {getStampIconLabel(currentStoreObj.stampIcon)} • +{WELCOME_GIFT_STAMPS} iniciales gratis
                          </span>
                        </div>

                        <div className="stat stat-green">
                          <div className="stat-top">
                            <span className="stat-label">3. Premio Oficial</span>
                            <div className="stat-icon"><Gift size={15} /></div>
                          </div>
                          <div style={{ fontSize: '0.92rem', fontWeight: 800, color: '#15803D', lineHeight: 1.25, margin: '4px 0' }}>
                            {currentStoreObj.rewardTitle || 'Producto o Servicio de Cortesía'}
                          </div>
                          <span className="stat-hint">Canje sin costo extra en mostrador</span>
                        </div>

                        <div className="stat stat-blue">
                          <div className="stat-top">
                            <span className="stat-label">4. Consumo Mínimo</span>
                            <div className="stat-icon"><DollarSign size={15} /></div>
                          </div>
                          <span className="stat-value" style={{ fontSize: '1.35rem' }}>
                            ${storeMinPurchase} USD
                          </span>
                          <span className="stat-hint">Por cada sello acreditado (Tasa BCV)</span>
                        </div>
                      </div>

                      {/* Tarjeta de Transición a Facturación */}
                      <div className="glass-panel" style={{
                        background: '#FFFFFF',
                        padding: '18px 20px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: '14px'
                      }}>
                        <div style={{ flex: 1, minWidth: '220px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '7px', marginBottom: '3px' }}>
                            <Receipt size={16} color="#70092B" />
                            <h4 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 800, color: 'var(--text-main)' }}>
                              ¿Listo para cobrar y sellar?
                            </h4>
                          </div>
                          <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', margin: 0, lineHeight: 1.4 }}>
                            Ve a facturación en caja para buscar clientes, registrar ventas y estampar sellos al instante.
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => setActiveTab('REGISTER_SALE')}
                          className="btn btn-primary btn-sm"
                        >
                          <Receipt size={15} />
                          <span>Ir a Facturación en Caja</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
                );
              })()}

              {/* MODULE 1: SELLAR CLIENTES / TERMINAL DE FIDELIDAD */}
              {activeTab === 'REGISTER_SALE' && (
                <div className="pos-checkout-grid">
                  {/* Left Column: Client Identification & Commercial Rules */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>

                    {/* Section: Client Identification */}
                    <div className="glass-panel" style={{ padding: '20px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
                        <h3 style={{ fontSize: '1.02rem', fontWeight: 800, margin: 0 }}>1. Cliente</h3>
                        <button
                          type="button"
                          onClick={() => setShowPosCameraScanner(true)}
                          className="btn btn-secondary btn-sm"
                          title="Escanear tarjeta o QR del cliente"
                        >
                          <Camera size={14} color="#70092B" />
                          <span>Escanear QR</span>
                        </button>
                      </div>

                      {/* Quick search input */}
                      <div style={{ position: 'relative', marginBottom: '10px' }}>
                        <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-dim)' }} />
                        <input
                          type="text"
                          className="form-input"
                          placeholder="Escribe Cédula (Ej. 12345678), Teléfono o Nombre..."
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          style={{ paddingLeft: '36px' }}
                        />
                        {searchQuery && (
                          <button
                            onClick={() => setSearchQuery('')}
                            style={{
                              position: 'absolute',
                              right: '10px',
                              top: '50%',
                              transform: 'translateY(-50%)',
                              background: 'none',
                              border: 'none',
                              color: 'var(--text-muted)',
                              cursor: 'pointer'
                            }}
                          >
                            <X size={15} />
                          </button>
                        )}
                      </div>

                      {/* Search results */}
                      {searchQuery.trim() !== '' && filteredClients.length > 0 && (
                        <div style={{
                          background: '#FFFFFF',
                          border: '1.5px solid var(--border-subtle)',
                          borderRadius: 'var(--radius-md)',
                          maxHeight: '220px',
                          overflowY: 'auto',
                          marginBottom: '14px',
                          boxShadow: '0 4px 14px rgba(0,0,0,0.06)'
                        }}>
                          <div style={{ padding: '6px 12px', background: '#F9FAFB', borderBottom: '1px solid var(--border-subtle)', fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)' }}>
                            CLIENTES REGISTRADOS ENCONTRADOS ({filteredClients.length}):
                          </div>
                          {filteredClients.map(client => {
                            const pastPurchases = clientPurchasesCountMap[client.id] || 0;
                            const clientCard = getClientStoreCard(client);
                            const cardStamps = clientCard ? Number(clientCard.currentStamps || 0) : 0;
                            const cardTarget = clientCard ? Number(clientCard.stampsTarget || safeStore.stampsTarget || 6) : Number(safeStore.stampsTarget || 6);
                            return (
                              <div
                                key={client.id}
                                onClick={() => {
                                  setIdentifiedClient(client);
                                  setSearchQuery('');
                                }}
                                style={{
                                  padding: '10px 14px',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  borderBottom: '1px solid var(--border-subtle)',
                                  cursor: 'pointer',
                                  gap: '10px'
                                }}
                                onMouseEnter={(e) => e.currentTarget.style.background = '#F6F3FF'}
                                onMouseLeave={(e) => e.currentTarget.style.background = '#FFFFFF'}
                              >
                                <div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <strong style={{ fontSize: '0.92rem' }}>{client.name}</strong>
                                    {pastPurchases > 0 ? (
                                      <span className="badge badge-accent" style={{ fontSize: '0.68rem', padding: '2px 6px' }}>
                                        ⭐ {pastPurchases} {pastPurchases === 1 ? 'compra previa aquí' : 'compras previas aquí'}
                                      </span>
                                    ) : (
                                      <span className="badge badge-secondary" style={{ fontSize: '0.68rem', padding: '2px 6px' }}>
                                        Registrado en fidely
                                      </span>
                                    )}
                                  </div>
                                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                                    Cédula: <strong>{client.docId}</strong> • Tlf: {client.phone}
                                  </div>
                                </div>

                                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                  <div style={{ fontWeight: 800, fontSize: '0.86rem', color: 'var(--c-primary)' }}>
                                    ⭐ {cardStamps}/{cardTarget} sellos
                                  </div>
                                  <span className="btn btn-outline" style={{ padding: '3px 8px', fontSize: '0.7rem', marginTop: '2px' }}>
                                    Seleccionar
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* When search has no results */}
                      {searchQuery.trim() !== '' && filteredClients.length === 0 && (
                        <div style={{
                          padding: '16px',
                          textAlign: 'center',
                          background: '#FFFDF5',
                          border: '1.5px dashed #FDE68A',
                          borderRadius: 'var(--radius-md)',
                          marginBottom: '14px'
                        }}>
                          <div style={{ fontWeight: 800, fontSize: '0.9rem', color: '#92400E' }}>
                            No encontramos ningún cliente registrado con "{searchQuery}"
                          </div>
                          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
                            Pídele al cliente que escanee el código QR de tu mostrador con la app FideliClub para afiliarse y recibir su tarjeta al instante.
                          </div>
                        </div>
                      )}

                      {/* Quick Toggle: Clientes frecuentes de este local */}
                      {!identifiedClient && searchQuery.trim() === '' && (
                        <div style={{ marginBottom: '12px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 0' }}>
                            <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                              👥 Clientes con compras anteriores en este local: <strong>{previousStoreClients.length}</strong>
                            </span>
                            {previousStoreClients.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setShowStoreClientsList(!showStoreClientsList)}
                                className="btn btn-outline"
                                style={{ padding: '3px 8px', fontSize: '0.72rem' }}
                              >
                                {showStoreClientsList ? 'Ocultar Lista' : 'Ver Clientes del Local'}
                              </button>
                            )}
                          </div>

                          {showStoreClientsList && previousStoreClients.length > 0 && (
                            <div style={{
                              background: '#FFFFFF',
                              border: '1px solid var(--border-subtle)',
                              borderRadius: 'var(--radius-sm)',
                              maxHeight: '180px',
                              overflowY: 'auto',
                              marginTop: '6px',
                              boxShadow: '0 2px 8px rgba(0,0,0,0.05)'
                            }}>
                              {previousStoreClients.map(client => {
                                const count = clientPurchasesCountMap[client.id] || 0;
                                const clientCard = getClientStoreCard(client);
                                const cardStamps = clientCard ? Number(clientCard.currentStamps || 0) : 0;
                                const cardTarget = clientCard ? Number(clientCard.stampsTarget || safeStore.stampsTarget || 6) : Number(safeStore.stampsTarget || 6);
                                return (
                                  <div
                                    key={client.id}
                                    onClick={() => {
                                      setIdentifiedClient(client);
                                      setShowStoreClientsList(false);
                                    }}
                                    style={{
                                      padding: '8px 12px',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                      borderBottom: '1px solid var(--border-subtle)',
                                      cursor: 'pointer'
                                    }}
                                    onMouseEnter={(e) => e.currentTarget.style.background = '#F9FAFB'}
                                    onMouseLeave={(e) => e.currentTarget.style.background = '#FFFFFF'}
                                  >
                                    <div>
                                      <div style={{ fontWeight: 700, fontSize: '0.86rem' }}>{client.name}</div>
                                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                                        Cédula: {client.docId} • {count} {count === 1 ? 'compra anterior' : 'compras anteriores'}
                                      </div>
                                    </div>
                                    <span className="badge badge-accent" style={{ fontSize: '0.74rem' }}>
                                      ⭐ {cardStamps}/{cardTarget} sellos
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Identified Client Card */}
                      {identifiedClient ? (
                        <div style={{
                          background: '#FDF2F4',
                          border: '1px solid #F3D0D8',
                          borderRadius: '18px',
                          padding: '16px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '12px'
                        }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                              <div style={{
                                width: '44px',
                                height: '44px',
                                borderRadius: '50%',
                                background: '#70092B',
                                border: '2px solid #F5B700',
                                color: '#FFFFFF',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontWeight: 800,
                                fontSize: '0.96rem',
                                flexShrink: 0
                              }}>
                                {identifiedClient.name.slice(0, 2).toUpperCase()}
                              </div>
                              <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                  <strong style={{ fontSize: '1rem', color: '#1C1917' }}>{identifiedClient.name}</strong>
                                  <span className="badge badge-vino">{identifiedClient.tier}</span>
                                </div>
                                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                                  Cédula: <strong>{identifiedClient.docId}</strong> • {identifiedClient.phone}
                                </div>
                                {clientPurchasesCountMap[identifiedClient.id] > 0 && (
                                  <div style={{ fontSize: '0.72rem', color: '#70092B', fontWeight: 700, marginTop: '2px' }}>
                                    {clientPurchasesCountMap[identifiedClient.id]} compras previas en este local
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Tarjeta de Sellos del Cliente (Limpia en Blanco & Dorado/Vinotinto) */}
                          {(() => {
                            const clientCard = getClientStoreCard(identifiedClient);
                            const currentStamps = clientCard ? Number(clientCard.currentStamps || 0) : 0;
                            const targetStamps = clientCard ? Number(clientCard.stampsTarget || safeStore.stampsTarget || 6) : Number(safeStore.stampsTarget || 6);
                            const rawRewards = (selectedStore.stampRewards && selectedStore.stampRewards.length > 0)
                              ? selectedStore.stampRewards
                              : (clientCard?.stampRewards || [
                                { id: 'def_r', stamps: targetStamps, title: selectedStore.rewardTitle || 'Premio de Fidelidad', icon: '🎁' }
                              ]);
                            const rewards = [...rawRewards].sort((a, b) => Number(a.stamps) - Number(b.stamps));
                            const canClaimAny = rewards.some(r => currentStamps >= Number(r.stamps));
                            const nextReward = rewards.find(r => currentStamps < Number(r.stamps)) || rewards[rewards.length - 1];

                            return (
                              <div style={{
                                background: '#FFFFFF',
                                border: '1px solid #EAE0DA',
                                padding: '10px 14px',
                                borderRadius: '14px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                flexWrap: 'wrap',
                                gap: '10px'
                              }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                  <div style={{
                                    width: '36px',
                                    height: '36px',
                                    borderRadius: '50%',
                                    background: canClaimAny ? '#FEF9E7' : '#FDF2F4',
                                    border: `1px solid ${canClaimAny ? '#FDE68A' : '#F3D0D8'}`,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    fontSize: '1.1rem',
                                    flexShrink: 0
                                  }}>
                                    {canClaimAny ? '🎁' : '⭐'}
                                  </div>
                                  <div>
                                    <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 800 }}>
                                      Tarjeta de Sellos
                                    </div>
                                    <div style={{ fontSize: '1.08rem', fontWeight: 800, color: '#70092B', lineHeight: 1.2 }}>
                                      {currentStamps} de {targetStamps} <span style={{ fontSize: '0.78rem', fontWeight: 600 }}>sellos</span>
                                    </div>
                                  </div>
                                </div>
                                <span className={`badge ${canClaimAny ? 'badge-gold' : 'badge-gray'}`}>
                                  {canClaimAny ? 'Premio listo' : `Meta: ${nextReward?.title || 'Premio'}`}
                                </span>
                              </div>
                            );
                          })()}

                          {/* Botones Pill Limpios */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              onClick={() => setShowClientStampsHistoryModal(true)}
                              className="btn btn-secondary btn-sm"
                            >
                              <History size={14} color="#70092B" />
                              <span>Historial ({clientStoreStampHistory.length})</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setIdentifiedClient(null);
                                if (activeQrCreditUsd > 0) handleCancelApprovedQrCredit();
                              }}
                              className="btn btn-outline btn-sm"
                            >
                              Cambiar
                            </button>
                          </div>

                          {/* Premios listos para canjear (Compacto en Dorado & Vinotinto) */}
                          {(() => {
                            const clientCard = (identifiedClient.loyaltyCards || []).find(c => c.storeId === safeStore.id);
                            if (!clientCard) return null;
                            const currentStamps = Number(clientCard.currentStamps || 0);
                            const rawRewards = (selectedStore.stampRewards && selectedStore.stampRewards.length > 0)
                              ? selectedStore.stampRewards
                              : (clientCard.stampRewards || [{ id: 'def', stamps: Number(selectedStore.stampsTarget || 6), title: selectedStore.rewardTitle || 'Premio', icon: '🎁' }]);
                            const rewards = [...rawRewards].sort((a, b) => Number(a.stamps) - Number(b.stamps));
                            const claimable = rewards.filter(r => currentStamps >= Number(r.stamps));

                            if (claimable.length === 0) return null;

                            return (
                              <div style={{
                                padding: '10px 12px',
                                background: '#FEF9E7',
                                borderRadius: '14px',
                                border: '1px solid #FDE68A',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '8px'
                              }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.76rem', color: '#92400E', fontWeight: 800 }}>
                                  <Gift size={15} color="#B45309" />
                                  <span>Premio disponible para canjear ahora:</span>
                                </div>
                                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                  {claimable.map((r, i) => (
                                    <button
                                      key={r.id || i}
                                      type="button"
                                      onClick={() => handleRedeemStampRewardInPos(r)}
                                      className="btn btn-primary btn-sm"
                                      title={`Canjear "${r.title}" descontando ${r.stamps} sellos`}
                                    >
                                      <span>{r.icon || '🎁'}</span>
                                      <span>Entregar: {r.title} (-{r.stamps} sellos)</span>
                                    </button>
                                  ))}
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      ) : (
                        <div style={{
                          padding: '14px',
                          textAlign: 'center',
                          background: '#FAFAFA',
                          borderRadius: 'var(--radius-md)',
                          border: '1.5px dashed var(--border-subtle)',
                          color: 'var(--text-muted)',
                          fontSize: '0.82rem'
                        }}>
                          <QrCode size={22} style={{ opacity: 0.6, marginBottom: '4px', color: 'var(--c-primary)' }} />
                          <div>Escribe la cédula o teléfono arriba para consultar si el cliente ya está registrado.</div>
                        </div>
                      )}
                    </div>

                    {/* Regla mínima compacta (sin tarjeta larga de reglas) */}
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      padding: '12px 16px',
                      background: '#FFFFFF',
                      border: '1px solid #EAE0DA',
                      borderRadius: '16px',
                      fontSize: '0.80rem',
                      color: 'var(--text-muted)'
                    }}>
                      <span>
                        Compra mínima para sello: <strong style={{ color: '#70092B' }}>US${storeMinPurchase.toFixed(2)}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowStoreProfileModal(true)}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: '#70092B',
                          fontWeight: 700,
                          fontSize: '0.76rem',
                          cursor: 'pointer',
                          textDecoration: 'underline'
                        }}
                      >
                        Editar mínimo
                      </button>
                    </div>
                  </div>

                  {/* Right Column: Checkout Form & Stats */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
                    <div className="glass-panel" style={{ padding: '22px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', flexWrap: 'wrap', gap: '8px' }}>
                        <h3 style={{ fontSize: '1.05rem', fontWeight: 800, margin: 0, color: '#1C1917' }}>
                          2. Registro de Cobro
                        </h3>
                        <span style={{
                          fontSize: '0.74rem',
                          fontWeight: 800,
                          color: '#70092B',
                          background: '#FDF2F5',
                          border: '1px solid #F5CFD9',
                          padding: '4px 12px',
                          borderRadius: '9999px'
                        }}>
                          BCV: {config.vesExchangeRate} Bs/$
                        </span>

                        {/* Mode Switch: Factura por Ítems vs Venta Rápida (Oculto temporalmente por solicitud de catálogo y precios) */}
                        {false && (
                          <div style={{
                            display: 'flex',
                            background: '#F8FAFC',
                            padding: '3px',
                            borderRadius: '10px',
                            border: '1px solid #E2E8F0'
                          }}>
                            <button
                              type="button"
                              onClick={() => setBillingMode('ITEMS')}
                              style={{
                                padding: '6px 12px',
                                borderRadius: '8px',
                                border: 'none',
                                fontSize: '0.75rem',
                                fontWeight: 800,
                                cursor: 'pointer',
                                background: billingMode === 'ITEMS' ? 'var(--c-primary)' : 'transparent',
                                color: billingMode === 'ITEMS' ? '#FFFFFF' : 'var(--text-muted)',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '5px',
                                transition: 'all 0.15s ease'
                              }}
                            >
                              <ShoppingCart size={13} />
                              <span>Factura por Ítems ({cartItems.length})</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setBillingMode('QUICK')}
                              style={{
                                padding: '6px 12px',
                                borderRadius: '8px',
                                border: 'none',
                                fontSize: '0.75rem',
                                fontWeight: 800,
                                cursor: 'pointer',
                                background: billingMode === 'QUICK' ? 'var(--c-primary)' : 'transparent',
                                color: billingMode === 'QUICK' ? '#FFFFFF' : 'var(--text-muted)',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '5px',
                                transition: 'all 0.15s ease'
                              }}
                            >
                              <Calculator size={13} />
                              <span>Monto Rápido</span>
                            </button>
                          </div>
                        )}
                      </div>

                      <form onSubmit={handleRegisterPurchase}>
                        {/* Reference & Tax Control input */}
                        <div className="form-group" style={{ marginBottom: '14px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                            <label className="form-label" style={{ marginBottom: 0 }}>
                              N° Factura / Referencia
                            </label>
                            <button
                              type="button"
                              onClick={() => setInvoiceRef(`FAC-${Date.now().toString().slice(-5)}`)}
                              className="quick-action-chip chip-vino"
                              style={{ padding: '4px 10px', fontSize: '0.72rem' }}
                            >
                              + Autogenerar
                            </button>
                          </div>
                          <input
                            type="text"
                            className="form-input"
                            placeholder="Ej. FAC-01048"
                            value={invoiceRef}
                            onChange={(e) => setInvoiceRef(e.target.value)}
                            style={{
                              borderColor: isDuplicateRef ? 'var(--c-rose)' : undefined,
                              textTransform: 'uppercase'
                            }}
                          />
                        </div>

                        {/* MODE A: FACTURACIÓN POR ÍTEMS & CATÁLOGO */}
                        {billingMode === 'ITEMS' && (
                          <div style={{ marginBottom: '16px' }}>
                            {/* Catalog Picker */}
                            <div style={{
                              background: '#FFFFFF',
                              border: '1px solid var(--border-subtle)',
                              borderRadius: 'var(--radius-md)',
                              padding: '14px',
                              marginBottom: '14px'
                            }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                                <span style={{ fontSize: '0.80rem', fontWeight: 800, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                  <Package size={14} color="var(--c-primary)" />
                                  Agregar del Catálogo de {safeStore.name}
                                </span>
                                <div style={{ display: 'flex', gap: '6px' }}>
                                  <button
                                    type="button"
                                    onClick={() => setShowQuickItemModal(true)}
                                    className="btn btn-secondary"
                                    style={{ padding: '4px 10px', fontSize: '0.72rem', display: 'flex', alignItems: 'center', gap: '4px' }}
                                  >
                                    <Plus size={13} />
                                    <span>+ Ítem Manual</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setActiveTab('PRODUCTS_CATALOG')}
                                    className="btn btn-outline hide-on-mobile"
                                    style={{ padding: '4px 10px', fontSize: '0.72rem' }}
                                  >
                                    ⚙️ Catálogo
                                  </button>
                                </div>
                              </div>

                              {/* Quick Search */}
                              <input
                                type="text"
                                placeholder="Buscar producto o servicio..."
                                value={productSearch}
                                onChange={(e) => setProductSearch(e.target.value)}
                                className="form-input"
                                style={{ fontSize: '0.80rem', padding: '6px 10px', marginBottom: '10px' }}
                              />

                              {/* Product Chips */}
                              {storeProducts.length === 0 ? (
                                <div style={{ padding: '12px', textAlign: 'center', background: '#F8FAFC', borderRadius: '8px', fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                                  No tienes productos guardados en esta tienda aún.{' '}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setProductForm({ code: '', name: '', category: 'Servicio', priceUsd: 10, taxType: 'GRAVABLE_16', isService: true, stock: 100 });
                                      setShowProductModal(true);
                                    }}
                                    style={{ background: 'none', border: 'none', color: 'var(--c-primary)', fontWeight: 800, cursor: 'pointer', textDecoration: 'underline' }}
                                  >
                                    + Crear primer producto
                                  </button>
                                  {' '}o añade un <strong>+ Ítem Manual</strong>.
                                </div>
                              ) : (
                                <div style={{
                                  display: 'grid',
                                  gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))',
                                  gap: '8px',
                                  maxHeight: '160px',
                                  overflowY: 'auto',
                                  paddingRight: '4px'
                                }}>
                                  {storeProducts
                                    .filter(p => !productSearch.trim() || p.name.toLowerCase().includes(productSearch.toLowerCase()) || (p.code && p.code.toLowerCase().includes(productSearch.toLowerCase())))
                                    .map(p => {
                                      const pVes = ((parseFloat(p.priceUsd) || 0) * (config.vesExchangeRate || 1)).toFixed(2);
                                      return (
                                        <div
                                          key={p.id}
                                          onClick={() => handleAddToCart(p)}
                                          style={{
                                            padding: '8px 10px',
                                            borderRadius: '8px',
                                            border: '1px solid #E2E8F0',
                                            background: '#F8FAFC',
                                            cursor: 'pointer',
                                            display: 'flex',
                                            flexDirection: 'column',
                                            justifyContent: 'space-between',
                                            transition: 'all 0.15s ease'
                                          }}
                                          onMouseEnter={(e) => e.currentTarget.style.borderColor = 'var(--c-primary)'}
                                          onMouseLeave={(e) => e.currentTarget.style.borderColor = '#E2E8F0'}
                                          title="Haz clic para agregar a la factura"
                                        >
                                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '4px', marginBottom: '3px' }}>
                                            <span style={{ fontWeight: 700, fontSize: '0.78rem', color: 'var(--text-main)', lineHeight: 1.2 }}>
                                              {p.name}
                                            </span>
                                            <span style={{
                                              fontSize: '0.60rem',
                                              fontWeight: 800,
                                              padding: '1px 5px',
                                              borderRadius: '4px',
                                              background: p.taxType === 'EXENTO_0' ? '#E0F2FE' : '#DCFCE7',
                                              color: p.taxType === 'EXENTO_0' ? '#0369A1' : '#15803D'
                                            }}>
                                              {p.taxType === 'EXENTO_0' ? 'Exento' : '16%'}
                                            </span>
                                          </div>
                                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                                            <span style={{ fontSize: '0.86rem', fontWeight: 800, color: 'var(--c-primary)' }}>
                                              ${parseFloat(p.priceUsd).toFixed(2)}
                                            </span>
                                            <span style={{ fontSize: '0.66rem', color: 'var(--text-muted)' }}>
                                              Bs. {pVes}
                                            </span>
                                          </div>
                                        </div>
                                      );
                                    })}
                                </div>
                              )}
                            </div>

                            {/* Cart / Invoice Items Table */}
                            <div style={{
                              background: '#FFFFFF',
                              border: '1.5px solid var(--border-subtle)',
                              borderRadius: 'var(--radius-md)',
                              padding: '14px',
                              marginBottom: '14px'
                            }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                                <strong style={{ fontSize: '0.86rem', color: 'var(--text-main)' }}>
                                  Renglones de la Factura ({cartItems.length})
                                </strong>
                                {cartItems.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setCartItems([])}
                                    style={{ background: 'none', border: 'none', color: 'var(--c-rose)', fontSize: '0.72rem', cursor: 'pointer', fontWeight: 700 }}
                                  >
                                    Vaciar Carrito
                                  </button>
                                )}
                              </div>

                              {cartItems.length === 0 ? (
                                <div style={{
                                  padding: '24px 16px',
                                  textAlign: 'center',
                                  color: 'var(--text-muted)',
                                  fontSize: '0.80rem',
                                  border: '1px dashed #E5E7EB',
                                  borderRadius: '8px',
                                  background: '#FAFAFA'
                                }}>
                                  🛒 Factura vacía. Selecciona un producto arriba o pulsa <strong>"+ Ítem Manual"</strong> para facturar.
                                </div>
                              ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                  {cartItems.map((item) => {
                                    const rowTotalUsd = (parseFloat(item.priceUsd) || 0) * (parseInt(item.quantity) || 1);
                                    const rowTotalVes = rowTotalUsd * (config.vesExchangeRate || 1);
                                    return (
                                      <div
                                        key={item.id}
                                        style={{
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'space-between',
                                          padding: '8px 10px',
                                          background: '#F8FAFC',
                                          borderRadius: '8px',
                                          border: '1px solid #E2E8F0',
                                          gap: '10px',
                                          flexWrap: 'wrap'
                                        }}
                                      >
                                        <div style={{ minWidth: '130px', flex: 1 }}>
                                          <div style={{ fontWeight: 700, fontSize: '0.82rem', color: 'var(--text-main)' }}>
                                            {item.name}
                                          </div>
                                          <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            <span>${parseFloat(item.priceUsd).toFixed(2)} c/u</span>
                                            <span>•</span>
                                            <span style={{ color: item.taxType === 'EXENTO_0' ? '#0369A1' : '#15803D', fontWeight: 700 }}>
                                              {item.taxType === 'EXENTO_0' ? 'Exento (0%)' : 'Gravable (16% IVA)'}
                                            </span>
                                          </div>
                                        </div>

                                        {/* Stepper */}
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                          <button
                                            type="button"
                                            onClick={() => handleUpdateItemQty(item.id, -1)}
                                            style={{
                                              width: '24px',
                                              height: '24px',
                                              borderRadius: '6px',
                                              border: '1px solid #CBD5E1',
                                              background: '#FFFFFF',
                                              fontSize: '0.85rem',
                                              fontWeight: 800,
                                              cursor: 'pointer',
                                              display: 'flex',
                                              alignItems: 'center',
                                              justifyContent: 'center'
                                            }}
                                          >
                                            -
                                          </button>
                                          <span style={{ fontWeight: 800, fontSize: '0.86rem', minWidth: '18px', textAlign: 'center' }}>
                                            {item.quantity}
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() => handleUpdateItemQty(item.id, 1)}
                                            style={{
                                              width: '24px',
                                              height: '24px',
                                              borderRadius: '6px',
                                              border: '1px solid #CBD5E1',
                                              background: '#FFFFFF',
                                              fontSize: '0.85rem',
                                              fontWeight: 800,
                                              cursor: 'pointer',
                                              display: 'flex',
                                              alignItems: 'center',
                                              justifyContent: 'center'
                                            }}
                                          >
                                            +
                                          </button>
                                        </div>

                                        {/* Row Total */}
                                        <div style={{ textAlign: 'right', minWidth: '85px' }}>
                                          <div style={{ fontWeight: 800, fontSize: '0.88rem', color: 'var(--c-primary)' }}>
                                            ${rowTotalUsd.toFixed(2)}
                                          </div>
                                          <div style={{ fontSize: '0.66rem', color: 'var(--text-muted)' }}>
                                            Bs. {rowTotalVes.toFixed(2)}
                                          </div>
                                        </div>

                                        {/* Remove Button */}
                                        <button
                                          type="button"
                                          onClick={() => handleRemoveFromCart(item.id)}
                                          style={{
                                            background: 'none',
                                            border: 'none',
                                            color: 'var(--c-rose)',
                                            cursor: 'pointer',
                                            padding: '4px',
                                            display: 'flex',
                                            alignItems: 'center'
                                          }}
                                          title="Quitar ítem"
                                        >
                                          <Trash2 size={15} />
                                        </button>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>

                            {/* Accounting Breakdown */}
                            {cartItems.length > 0 && (
                              <div style={{
                                background: '#F8FAFC',
                                border: '1.5px solid #E2E8F0',
                                borderRadius: 'var(--radius-md)',
                                padding: '14px',
                                marginBottom: '14px'
                              }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                  <span style={{ fontSize: '0.74rem', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 800, color: 'var(--c-primary)' }}>
                                    Desglose Contable Fiscal (Bimoneda)
                                  </span>
                                  <span style={{ fontSize: '0.70rem', color: '#15803D', background: '#DCFCE7', padding: '2px 8px', borderRadius: '12px', fontWeight: 700 }}>
                                    ✓ Precios con IVA Incluido
                                  </span>
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.80rem' }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                    <span style={{ color: 'var(--text-muted)' }}>Base Imponible Gravable:</span>
                                    <strong>${cartTaxable16BaseUsd.toFixed(2)} ({(cartTaxable16BaseUsd * config.vesExchangeRate).toFixed(2)} VES)</strong>
                                  </div>
                                  {cartExemptUsd > 0 && (
                                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#0369A1' }}>
                                      <span>Ventas Exentas (0% IVA):</span>
                                      <strong>${cartExemptUsd.toFixed(2)} ({(cartExemptUsd * config.vesExchangeRate).toFixed(2)} VES)</strong>
                                    </div>
                                  )}
                                  {cartTax16Usd > 0 && (
                                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#15803D' }}>
                                      <span>IVA Determinado (16% Incluido en PVP):</span>
                                      <strong>${cartTax16Usd.toFixed(2)} ({(cartTax16Usd * config.vesExchangeRate).toFixed(2)} VES)</strong>
                                    </div>
                                  )}
                                  <div style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    borderTop: '1.5px solid #E2E8F0',
                                    paddingTop: '6px',
                                    marginTop: '3px',
                                    fontSize: '0.96rem'
                                  }}>
                                    <span style={{ fontWeight: 800, color: 'var(--text-main)' }}>Total Factura (PVP):</span>
                                    <div style={{ textAlign: 'right' }}>
                                      <strong style={{ color: 'var(--c-primary)', fontSize: '1.15rem' }}>
                                        US${cartGrossTotalUsd.toFixed(2)}
                                      </strong>
                                      <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', fontWeight: 700 }}>
                                        Bs. {(cartGrossTotalUsd * config.vesExchangeRate).toFixed(2)} VES
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {/* MODE B: VENTA RÁPIDA POR MONTO DIRECTO */}
                        {billingMode === 'QUICK' && (
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', marginBottom: '14px' }}>
                            {/* Currency selector */}
                            <div className="form-group">
                              <label className="form-label">Moneda de Pago</label>
                              <div style={{ display: 'flex', gap: '6px' }}>
                                <button
                                  type="button"
                                  onClick={() => setCurrency('USD')}
                                  className={`btn btn-sm ${currency === 'USD' ? 'btn-primary' : 'btn-outline'}`}
                                  style={{ flex: 1 }}
                                >
                                  USD ($)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setCurrency('VES')}
                                  className={`btn btn-sm ${currency === 'VES' ? 'btn-primary' : 'btn-outline'}`}
                                  style={{ flex: 1 }}
                                >
                                  Bs. (VES)
                                </button>
                              </div>
                            </div>

                            {/* Amount input */}
                            <div className="form-group">
                              <label className="form-label">
                                Monto Total ({currency})
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                className="form-input"
                                placeholder={currency === 'USD' ? 'Ej. 35.00' : 'Ej. 1380.00'}
                                value={amountInput}
                                onChange={(e) => setAmountInput(e.target.value)}
                                required={billingMode === 'QUICK'}
                                style={{ fontSize: '1.1rem', fontWeight: 700 }}
                              />
                            </div>
                          </div>
                        )}

                        {/* 3. SECCIÓN: CANJE DE PREMIO */}
                        <div style={{
                          background: '#FAF7F5',
                          border: '1px solid #EAE0DA',
                          borderRadius: '16px',
                          padding: '14px 16px',
                          marginBottom: '16px'
                        }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                              <div style={{ width: '34px', height: '34px', borderRadius: '10px', background: '#FDF2F5', color: '#70092B', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                <Gift size={18} />
                              </div>
                              <div>
                                <strong style={{ fontSize: '0.92rem', color: '#1C1917' }}>
                                  Canje de Premio
                                </strong>
                                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                                  {(() => {
                                    const clientCard = (identifiedClient?.loyaltyCards || []).find(c => isMatchStore(c.storeId, safeStore.id, c.storeName, safeStore.name));
                                    const currentStamps = clientCard ? Number(clientCard.currentStamps || 0) : 0;
                                    const targetStamps = clientCard ? Number(clientCard.stampsTarget || safeStore.stampsTarget || 6) : Number(safeStore.stampsTarget || 6);
                                    return identifiedClient
                                      ? `Sellos: ${currentStamps} / ${targetStamps}`
                                      : 'Identifica al cliente arriba para ver sus sellos';
                                  })()}
                                </div>
                              </div>
                            </div>

                            {!activeQrCreditUsd && !wantsApplyCoupon && (
                              <button
                                type="button"
                                disabled={!identifiedClient}
                                onClick={() => setWantsApplyCoupon(true)}
                                className="btn btn-primary btn-sm"
                                style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
                              >
                                <QrCode size={14} />
                                <span>Canjear / QR</span>
                              </button>
                            )}
                          </div>

                          {/* SECCIÓN DE CUPONES PROMOCIONALES / DESCUENTO DEL CLIENTE */}
                          {identifiedClient && clientAvailableCoupons.length > 0 && (
                            <div style={{
                              background: '#F0FDF4',
                              border: '1.5px solid #86EFAC',
                              borderRadius: '12px',
                              padding: '12px 14px',
                              marginTop: '10px',
                              marginBottom: '10px'
                            }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.84rem', fontWeight: 900, color: '#166534' }}>
                                  <span>🎟️ Cupones Promocionales de este Cliente ({clientAvailableCoupons.length})</span>
                                </div>
                                <span style={{ fontSize: '0.70rem', color: '#15803D', fontWeight: 700 }}>
                                  {selectedSaleCoupon ? '✓ 1 cupón en uso' : 'Selecciona para aplicar'}
                                </span>
                              </div>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                {clientAvailableCoupons.map(coupon => {
                                  const isSelected = selectedSaleCoupon?.id === coupon.id;
                                  return (
                                    <div
                                      key={coupon.id}
                                      style={{
                                        background: isSelected ? '#DCFCE7' : '#FFFFFF',
                                        border: isSelected ? '2px solid #16A34A' : '1px solid #BBF7D0',
                                        borderRadius: '10px',
                                        padding: '9px 12px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: '12px'
                                      }}
                                    >
                                      <div style={{ flex: 1, minWidth: 0 }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                          <strong style={{ fontSize: '0.86rem', color: '#14532D' }}>
                                            {coupon.rewardTitle || coupon.title}
                                          </strong>
                                          <span style={{
                                            fontSize: '0.70rem',
                                            fontFamily: 'monospace',
                                            background: '#F1F5F9',
                                            color: '#475569',
                                            padding: '1px 6px',
                                            borderRadius: '6px',
                                            fontWeight: 700
                                          }}>
                                            {coupon.voucherCode}
                                          </span>
                                          {coupon.isWelcomeCoupon && (
                                            <span style={{ fontSize: '0.66rem', background: '#FFEDD5', color: '#C2410C', padding: '1px 5px', borderRadius: '4px', fontWeight: 800 }}>
                                              Bienvenida 🎁
                                            </span>
                                          )}
                                        </div>
                                        {coupon.description && (
                                          <div style={{ fontSize: '0.72rem', color: '#166534', marginTop: '2px' }}>
                                            {coupon.description}
                                          </div>
                                        )}
                                      </div>
                                      <div>
                                        {isSelected ? (
                                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            <span style={{ fontSize: '0.74rem', fontWeight: 900, color: '#15803D' }}>
                                              ✓ Aplicado
                                            </span>
                                            <button
                                              type="button"
                                              onClick={() => setSelectedSaleCoupon(null)}
                                              style={{
                                                background: '#FEE2E2',
                                                border: '1px solid #FCA5A5',
                                                color: '#B91C1C',
                                                padding: '4px 8px',
                                                borderRadius: '8px',
                                                fontSize: '0.72rem',
                                                fontWeight: 800,
                                                cursor: 'pointer'
                                              }}
                                            >
                                              Quitar
                                            </button>
                                          </div>
                                        ) : (
                                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                            <button
                                              type="button"
                                              onClick={() => setSelectedSaleCoupon(coupon)}
                                              className="btn"
                                              style={{
                                                background: '#16A34A',
                                                color: '#FFFFFF',
                                                border: 'none',
                                                padding: '6px 10px',
                                                borderRadius: '8px',
                                                fontSize: '0.74rem',
                                                fontWeight: 800,
                                                cursor: 'pointer',
                                                boxShadow: '0 2px 6px rgba(22, 163, 74, 0.25)'
                                              }}
                                            >
                                              🛒 Usar con Venta
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => handleRedeemCouponWithoutSale(coupon)}
                                              className="btn"
                                              style={{
                                                background: '#0F172A',
                                                color: '#FFFFFF',
                                                border: 'none',
                                                padding: '6px 10px',
                                                borderRadius: '8px',
                                                fontSize: '0.74rem',
                                                fontWeight: 800,
                                                cursor: 'pointer'
                                              }}
                                              title="Canjear cupón directamente sin registrar monto de venta"
                                            >
                                              ⚡ Usar sin Venta
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* Estado informativo si no tiene solicitudes pendientes */}
                          {identifiedClient && pendingRedemptionsForStore.length === 0 && !activeQrCreditUsd && clientAvailableCoupons.length === 0 && (
                            <div style={{ fontSize: '0.78rem', color: 'var(--text-dim)', fontStyle: 'italic', marginTop: '8px' }}>
                              ℹ️ El cliente no tiene cupones ni solicitudes pendientes en este local. Acumulará +1 sello al completar su compra.
                            </div>
                          )}

                          {/* Panel activo cuando el cajero presiona "Habilitar Canje / Mostrar QR" */}
                          {wantsApplyCoupon && !activeQrCreditUsd && (
                            <div style={{
                              background: '#FFFFFF',
                              border: '1.5px dashed var(--c-primary)',
                              borderRadius: 'var(--radius-sm)',
                              padding: '16px',
                              marginTop: '12px'
                            }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                                <div style={{ fontWeight: 800, fontSize: '0.88rem', color: 'var(--c-primary)' }}>
                                  📲 Canje de Premio o Acreditación por Mostrador
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setWantsApplyCoupon(false)}
                                  className="btn btn-outline"
                                  style={{ padding: '3px 8px', fontSize: '0.72rem' }}
                                >
                                  Cerrar
                                </button>
                              </div>

                              <p style={{ fontSize: '0.82rem', color: 'var(--text-main)', marginBottom: '14px', lineHeight: 1.45 }}>
                                Pide al cliente que muestre su <strong>código QR personal</strong> desde su app <strong>fidely CLUB</strong> o que escanee el código QR de mostrador para acreditar su sello o canjear sus premios acumulados.
                              </p>

                              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
                                <button
                                  type="button"
                                  onClick={() => setShowStoreQrModal(true)}
                                  className="btn btn-secondary"
                                  style={{ padding: '8px 14px', fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: '6px' }}
                                >
                                  <QrCode size={16} />
                                  <span>Mostrar QR de Mostrador en Grande</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setShowPosCameraScanner(true)}
                                  className="btn btn-primary"
                                  style={{ padding: '8px 14px', fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: '6px' }}
                                >
                                  <Camera size={16} />
                                  <span>Escanear QR de Cliente con Cámara</span>
                                </button>
                              </div>

                              {/* Lista de solicitudes entrantes de este cliente si las hay */}
                              {pendingRedemptionsForStore.length > 0 && (
                                <div style={{ marginTop: '14px', borderTop: '1px solid var(--border-subtle)', paddingTop: '12px' }}>
                                  <div style={{ fontSize: '0.82rem', fontWeight: 800, color: '#15803D', marginBottom: '8px' }}>
                                    🔔 Solicitudes de Cupón recibidas en mostrador:
                                  </div>
                                  {pendingRedemptionsForStore.map(req => (
                                    <div key={req.id} style={{
                                      background: '#F0FDF4',
                                      border: '1.5px solid #86EFAC',
                                      borderRadius: '8px',
                                      padding: '10px 14px',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                      gap: '10px',
                                      marginBottom: '6px'
                                    }}>
                                      <div>
                                        <strong style={{ fontSize: '0.9rem' }}>{req.clientName}</strong>
                                        <div style={{ fontSize: '0.78rem', color: '#166534' }}>
                                          Cupón: {req.rewardTitle} (-{req.pointsCost} pts = <strong>-US${req.nominalValueUsd?.toFixed(2)}</strong>)
                                        </div>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => handleApprovePendingRedemption(req)}
                                        className="btn btn-primary"
                                        style={{ padding: '6px 12px', fontSize: '0.8rem' }}
                                      >
                                        ✓ Aprobar Cupón
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Cupón ya aplicado con éxito */}
                          {activeQrCreditUsd > 0 && (
                            <div style={{
                              background: '#F0FDF4',
                              border: '2px solid #22C55E',
                              borderRadius: 'var(--radius-sm)',
                              padding: '12px 16px',
                              marginTop: '10px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '12px',
                              flexWrap: 'wrap'
                            }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <div style={{
                                  width: '32px',
                                  height: '32px',
                                  borderRadius: '50%',
                                  background: '#15803D',
                                  color: '#FFFFFF',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  fontWeight: 800,
                                  flexShrink: 0
                                }}>
                                  <Check size={18} strokeWidth={3} />
                                </div>
                                <div>
                                  <div style={{ fontWeight: 800, fontSize: '0.92rem', color: '#14532D' }}>
                                    ✓ Cupón de Descuento Aplicado: -US${activeQrCreditUsd.toFixed(2)}
                                  </div>
                                  <div style={{ fontSize: '0.74rem', color: '#166534' }}>
                                    Descontado del saldo de recompensas del cliente por visitas anteriores.
                                  </div>
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={handleCancelApprovedQrCredit}
                                className="btn btn-outline"
                                style={{
                                  padding: '5px 10px',
                                  fontSize: '0.72rem',
                                  color: '#9F1239',
                                  borderColor: '#FECDD3',
                                  background: '#FFFFFF'
                                }}
                              >
                                Quitar Cupón
                              </button>
                            </div>
                          )}
                        </div>

                        {/* 4. RESUMEN DE COBRO COMPACTO (Solo visible al ingresar monto o aplicar premio) */}
                        {(rawAmount > 0 || activeQrCreditUsd > 0 || selectedSaleCoupon) && (
                          <div style={{
                            background: '#FAF7F5',
                            border: '1px solid #EAE0DA',
                            borderRadius: '16px',
                            padding: '14px 16px',
                            marginBottom: '16px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '8px'
                          }}>
                            {(activeQrCreditUsd > 0 || activeCouponDiscountUsd > 0) && (
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', color: '#15803D', fontWeight: 700 }}>
                                <span>Descuento / Premio:</span>
                                <span>-US${(activeQrCreditUsd + activeCouponDiscountUsd).toFixed(2)}</span>
                              </div>
                            )}
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                              <span style={{ fontSize: '0.88rem', fontWeight: 800, color: '#1C1917' }}>
                                Total a Cobrar:
                              </span>
                              <div style={{ textAlign: 'right' }}>
                                <span style={{ fontSize: '1.35rem', fontWeight: 900, color: '#70092B' }}>
                                  US${netAmountUsd.toFixed(2)}
                                </span>
                                <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-muted)', marginLeft: '6px' }}>
                                  ({netAmountVes.toFixed(2)} Bs)
                                </span>
                              </div>
                            </div>
                            <div style={{
                              padding: '7px 12px',
                              borderRadius: '10px',
                              fontSize: '0.78rem',
                              fontWeight: 800,
                              background: isEligible ? '#E8F7EE' : '#F3ECE8',
                              color: isEligible ? '#15803D' : '#78716C',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between'
                            }}>
                              <span>
                                {isEligible ? '✓ +1 Sello acreditado en su tarjeta' : `Monto menor a US$${storeMinPurchase.toFixed(2)} (sin sello)`}
                              </span>
                            </div>
                          </div>
                        )}

                        {/* Action Buttons: Split Payment vs Fast Pay */}
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '4px' }}>
                          <button
                            type="submit"
                            disabled={!identifiedClient || isDuplicateRef || rawAmount <= 0}
                            className="btn btn-primary"
                            style={{ flex: '1 1 200px' }}
                          >
                            <CheckCircle2 size={16} />
                            <span>
                              Cobrar ${netAmountUsd.toFixed(2)}{rawAmount >= storeMinPurchase ? ' (+1 Sello)' : ''}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={!identifiedClient || isDuplicateRef || rawAmount <= 0}
                            onClick={() => {
                              const initialMethod = currency === 'USD' ? 'cashUsd' : 'cashVes';
                              setSelectedPaymentMethod(initialMethod);
                              setMixedActiveMethods([initialMethod]);
                              setPaymentBreakdown({
                                cashUsd: initialMethod === 'cashUsd' ? netAmountUsd.toFixed(2) : '',
                                cashVes: initialMethod === 'cashVes' ? netAmountVes.toFixed(2) : '',
                                posDebitVes: '',
                                pagoMovilVes: '',
                                pagoMovilRef: '',
                                zelleUsd: '',
                                zelleRef: '',
                                transferVes: '',
                                transferRef: ''
                              });
                              setShowSplitPaymentModal(true);
                            }}
                            className="btn btn-secondary"
                            style={{ flex: '1 1 160px' }}
                          >
                            <Wallet size={16} />
                            <span>Cobro Mixto</span>
                          </button>
                        </div>
                      </form>
                    </div>

                    {/* Quick Shift Recap in Right Column */}
                    <div className="glass-panel" style={{ padding: '16px 20px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                        <span style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <ShieldCheck size={16} color="var(--c-primary)" />
                          Actividad de Sucursal Hoy
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveTab('SHIFT_SUMMARY')}
                          className="hide-on-mobile"
                          style={{ background: 'transparent', border: 'none', color: 'var(--c-primary)', fontSize: '0.74rem', fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' }}
                        >
                          Ver Arqueo Completo →
                        </button>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 90px), 1fr))', gap: '10px' }}>
                        <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-subtle)' }}>
                          <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>Ventas Hoy</div>
                          <div style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--text-main)' }}>{purchases.length}</div>
                        </div>
                        <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-subtle)' }}>
                          <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>Total USD</div>
                          <div style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--c-primary)' }}>${shiftTotalUsd.toFixed(2)}</div>
                        </div>
                        <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-subtle)' }}>
                          <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>Sellos Entregados</div>
                          <div style={{ fontSize: '1rem', fontWeight: 800, color: '#15803D' }}>+{shiftPointsIssued}</div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* MODULE 2: SOLICITUDES QR EN TIEMPO REAL */}
              {activeTab === 'PENDING_REQUESTS' && (
                <div style={{ maxWidth: '960px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>
                  {/* Header */}
                  <div className="glass-panel" style={{ padding: '20px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '14px' }}>
                    <div>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '4px 12px', borderRadius: '20px', background: 'var(--c-secondary-soft)', color: 'var(--c-primary)', fontWeight: 800, fontSize: '0.75rem', marginBottom: '8px' }}>
                        <Clock size={13} />
                        <span>Cola en Tiempo Real • {safeStore.name}</span>
                      </div>
                      <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--text-main)', margin: '0 0 4px' }}>
                        Solicitudes QR de Sellos & Recompensas
                      </h2>
                      <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: 0 }}>
                        Cada vez que un cliente escanea el código QR de tu mostrador, su solicitud de sello aparece aquí para tu aprobación inmediata.
                      </p>
                    </div>

                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <button
                        type="button"
                        onClick={() => setActiveTab('QR_DISPLAY')}
                        className="btn btn-secondary"
                        style={{ padding: '8px 14px', fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                      >
                        <QrCode size={15} />
                        <span>Ver QR de Mostrador</span>
                      </button>
                    </div>
                  </div>

                  {/* Pending Requests List */}
                  {pendingRedemptionsForStore.length === 0 ? (
                    <div className="glass-panel" style={{ padding: '40px 24px', textAlign: 'center' }}>
                      <div style={{
                        width: '64px',
                        height: '64px',
                        borderRadius: '50%',
                        background: 'var(--c-secondary-soft)',
                        color: 'var(--c-primary)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        margin: '0 auto 16px'
                      }}>
                        <CheckCircle2 size={32} />
                      </div>
                      <h3 style={{ fontSize: '1.1rem', fontWeight: 800, color: 'var(--text-main)', margin: '0 0 6px' }}>
                        ¡Todo al día! No hay solicitudes pendientes
                      </h3>
                      <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', maxWidth: '420px', margin: '0 auto 20px', lineHeight: 1.5 }}>
                        Cuando un cliente escanee el QR del mostrador con la app móvil de fidely CLUB, escucharás una alerta sonora y verás aquí su solicitud de sello.
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('QR_DISPLAY')}
                        className="btn btn-primary"
                        style={{ padding: '10px 20px', fontSize: '0.84rem', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                      >
                        <QrCode size={16} />
                        <span>Mostrar Código QR a los Clientes</span>
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                      <div style={{ fontSize: '0.88rem', fontWeight: 800, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{
                          background: 'var(--c-primary)',
                          color: '#FFFFFF',
                          borderRadius: '12px',
                          padding: '2px 8px',
                          fontSize: '0.78rem'
                        }}>
                          {pendingRedemptionsForStore.length}
                        </span>
                        <span>Solicitud(es) esperando tu validación:</span>
                      </div>

                      {pendingRedemptionsForStore.map(req => {
                        const reqClient = clients.find(c =>
                          c.id === req.clientId ||
                          (c.cedula && req.clientDocId && String(c.cedula).trim() === String(req.clientDocId).trim())
                        );
                        const clientCard = (reqClient?.loyaltyCards || []).find(c => isMatchStore(c.storeId, safeStore.id, c.storeName, safeStore.name));
                        const currentStamps = clientCard ? Number(clientCard.currentStamps || 0) : Number(req.currentStamps || 0);
                        const targetStamps = clientCard ? Number(clientCard.stampsTarget || safeStore.stampsTarget || 6) : Number(req.stampsTarget || safeStore.stampsTarget || 6);
                        const isRewardClaim = req.type === 'STAMP_REWARD_CLAIM' ||
                          req.isRewardClaim === true ||
                          req.claimType === 'REWARD' ||
                          (Boolean(req.rewardTitle) && !req.rewardTitle.includes('+1 Sello') && req.isStampRequest !== true && req.type !== 'STAMP_REQUEST');
                        const isStamp = !isRewardClaim && (req.type === 'STAMP_REQUEST' || req.isStampRequest === true || req.rewardTitle?.includes('+1 Sello'));

                        return (
                          <div
                            key={req.id}
                            className="glass-panel"
                            style={{
                              padding: '18px 20px',
                              borderLeft: isRewardClaim ? '5px solid #16A34A' : '5px solid var(--c-primary)',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              flexWrap: 'wrap',
                              gap: '16px',
                              background: isRewardClaim ? '#F0FDF4' : '#FFFFFF',
                              boxShadow: '0 4px 14px rgba(0,0,0,0.04)'
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '14px', minWidth: '240px', flex: 1 }}>
                              <div style={{
                                width: '48px',
                                height: '48px',
                                borderRadius: '50%',
                                background: isRewardClaim
                                  ? 'linear-gradient(135deg, #16A34A 0%, #15803D 100%)'
                                  : 'linear-gradient(135deg, var(--c-primary) 0%, #70092B 100%)',
                                color: '#FFFFFF',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontWeight: 900,
                                fontSize: isRewardClaim ? '1.4rem' : '1.05rem',
                                flexShrink: 0
                              }}>
                                {isRewardClaim ? '🎁' : (req.clientName?.slice(0, 2).toUpperCase() || 'CL')}
                              </div>

                              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                  <strong style={{ fontSize: '1rem', color: 'var(--text-main)' }}>{req.clientName}</strong>
                                  {req.clientDocId && (
                                    <span className="badge badge-accent" style={{ fontSize: '0.72rem' }}>
                                      Doc: {req.clientDocId}
                                    </span>
                                  )}
                                  {isRewardClaim && (
                                    <span style={{ fontSize: '0.7rem', background: '#DCFCE7', color: '#166534', fontWeight: 800, padding: '2px 8px', borderRadius: '10px', border: '1px solid #86EFAC' }}>
                                      CANJE DE PREMIO
                                    </span>
                                  )}
                                  <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                                    {req.dateGenerated || req.date || 'Hoy'}
                                  </span>
                                </div>

                                {isRewardClaim ? (
                                  <div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.96rem', fontWeight: 900, color: '#15803D' }}>
                                      <span>🎁 Premio a entregar:</span>
                                      <span style={{ color: 'var(--c-primary)', textDecoration: 'underline' }}>{req.rewardTitle}</span>
                                      {req.voucherCode && (
                                        <span className="badge" style={{ fontSize: '0.7rem', background: '#FEF3C7', color: '#92400E' }}>
                                          {req.voucherCode}
                                        </span>
                                      )}
                                    </div>
                                    <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                                      Costo: <strong>{req.stampsCost || targetStamps} sellos</strong> • Estado del socio en tu tienda: <strong>{currentStamps} sellos acumulados</strong>
                                      <span style={{ color: '#15803D', fontWeight: 800, marginLeft: '6px' }}>
                                        ✓ Al aprobar, entrégale el premio físico y se descontarán sus sellos.
                                      </span>
                                    </div>
                                  </div>
                                ) : isStamp ? (
                                  <div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.86rem', fontWeight: 800, color: '#15803D' }}>
                                      <span>📍 Solicitud de Sello Digital (+1 Sello)</span>
                                    </div>
                                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                                      Estado actual en tu tienda: <strong>{currentStamps} de {targetStamps} sellos</strong>
                                      {currentStamps + 1 >= targetStamps ? (
                                        <span style={{ color: '#B45309', fontWeight: 800, marginLeft: '6px' }}>
                                          🎉 ¡Al aprobar completará su tarjeta!
                                        </span>
                                      ) : null}
                                    </div>
                                    {/* Stamp visual dots */}
                                    <div style={{ display: 'flex', gap: '5px', marginTop: '6px' }}>
                                      {Array.from({ length: targetStamps }).map((_, sIdx) => {
                                        const isFilled = sIdx < currentStamps;
                                        const isNext = sIdx === currentStamps;
                                        return (
                                          <div
                                            key={sIdx}
                                            style={{
                                              width: '20px',
                                              height: '20px',
                                              borderRadius: '50%',
                                              background: isFilled ? 'var(--c-primary)' : isNext ? '#FEF3C7' : '#F3F4F6',
                                              border: isNext ? '2px dashed #F59E0B' : '1px solid #E5E7EB',
                                              display: 'flex',
                                              alignItems: 'center',
                                              justifyContent: 'center',
                                              fontSize: '10px',
                                              color: isFilled ? '#FFF' : '#92400E',
                                              fontWeight: 800
                                            }}
                                            title={isFilled ? `Sello ${sIdx + 1}` : isNext ? 'Próximo sello a acreditar (+1)' : `Pendiente ${sIdx + 1}`}
                                          >
                                            {isFilled ? '✓' : isNext ? '+1' : sIdx + 1}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>
                                ) : (
                                  <div>
                                    <div style={{ fontSize: '0.86rem', fontWeight: 800, color: 'var(--c-primary)' }}>
                                      🎁 Recompensa: {req.rewardTitle}
                                    </div>
                                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                                      Costo: {req.stampsCost || req.stampsRequired || 0} sellos
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Action Buttons */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                onClick={() => {
                                  if (isRewardClaim) {
                                    handleRejectStampRewardClaim(req);
                                  } else if (isStamp) {
                                    handleRejectStampRequest(req);
                                  } else {
                                    setSelectedPendingRedemption(req);
                                    setShowRejectForm(true);
                                  }
                                }}
                                className="btn btn-outline"
                                style={{
                                  padding: '9px 16px',
                                  fontSize: '0.82rem',
                                  color: 'var(--c-rose)',
                                  borderColor: '#FECDD3'
                                }}
                              >
                                ✕ Rechazar
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  if (isRewardClaim) {
                                    handleApproveStampRewardClaim(req);
                                  } else if (isStamp) {
                                    handleApproveStampRequest(req);
                                  } else {
                                    handleApprovePendingRedemption(req);
                                  }
                                }}
                                className="btn btn-accent"
                                style={{
                                  padding: '10px 20px',
                                  fontSize: '0.88rem',
                                  fontWeight: 900,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                  background: isRewardClaim ? '#16A34A' : undefined,
                                  borderColor: isRewardClaim ? '#15803D' : undefined,
                                  boxShadow: isRewardClaim
                                    ? '0 4px 12px rgba(22, 163, 74, 0.3)'
                                    : '0 4px 12px rgba(156, 56, 42, 0.2)'
                                }}
                              >
                                <CheckCircle2 size={16} />
                                <span>{isRewardClaim ? '🎁 Aprobar y Entregar Premio' : isStamp ? '✓ Aprobar Sello (+1)' : '✓ Aprobar Canje'}</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Approved Stamps & Redemptions History for Today */}
                  {(() => {
                    const approvedToday = redemptions
                      .filter(r =>
                        r.status === 'APROBADO' &&
                        isMatchStore(r.storeId, safeStore.id, r.storeName, safeStore.name)
                      )
                      .sort((a, b) => {
                        const dateA = String(a.approvedAt || a.dateUsed || a.date || '');
                        const dateB = String(b.approvedAt || b.dateUsed || b.date || '');
                        return dateB.localeCompare(dateA);
                      })
                      .slice(0, 5);

                    if (approvedToday.length === 0) return null;

                    return (
                      <div className="glass-panel" style={{ padding: '20px' }}>
                        <h4 style={{ fontSize: '0.92rem', fontWeight: 800, color: 'var(--text-main)', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <Award size={16} color="var(--c-primary)" />
                          <span>Sellos & Canjes Aprobados Recientes ({safeStore.name})</span>
                        </h4>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                          {approvedToday.map(appr => (
                            <div
                              key={appr.id}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                padding: '10px 14px',
                                background: '#F9FAFB',
                                borderRadius: '10px',
                                fontSize: '0.82rem'
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <div style={{
                                  width: '24px',
                                  height: '24px',
                                  borderRadius: '50%',
                                  background: '#DCFCE7',
                                  color: '#15803D',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  fontWeight: 900,
                                  fontSize: '12px'
                                }}>
                                  ✓
                                </div>
                                <div>
                                  <span style={{ fontWeight: 700, color: 'var(--text-main)' }}>{appr.clientName}</span>
                                  <span style={{ color: 'var(--text-dim)', marginLeft: '8px' }}>
                                    {appr.approvedAt || appr.dateUsed || appr.date}
                                  </span>
                                </div>
                              </div>

                              <div style={{ fontWeight: 800, color: '#15803D' }}>
                                {(appr.type === 'STAMP_REWARD_CLAIM' || appr.isRewardClaim || (appr.rewardTitle && !appr.rewardTitle.includes('+1 Sello')))
                                  ? `🎁 Premio Canjeado: ${appr.rewardTitle || 'Premio'}`
                                  : `+1 Sello Digital Acreditado`}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}


              {/* MODULE 3: CATÁLOGO DE PRODUCTOS Y PRECIOS (Ocultado temporalmente) */}
              {false && activeTab === 'PRODUCTS_CATALOG' && (
                <div style={{ maxWidth: '1080px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>
                  {/* Header Panel */}
                  <div className="glass-panel" style={{ padding: '20px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '14px' }}>
                    <div>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '4px 12px', borderRadius: '20px', background: 'var(--c-secondary-soft)', color: 'var(--c-primary)', fontWeight: 800, fontSize: '0.75rem', marginBottom: '8px' }}>
                        <Package size={13} />
                        <span>Inventario & Lista de Precios • {safeStore.name}</span>
                      </div>
                      <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--text-main)', margin: '0 0 4px' }}>
                        Catálogo de Productos y Servicios
                      </h2>
                      <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: 0 }}>
                        Configura tus ítems, precios en USD/Bs y alícuota de IVA para agilizar las ventas en caja y el cálculo de sellos.
                      </p>
                    </div>

                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingProduct(null);
                          setProductForm({ code: '', name: '', category: 'Servicio', priceUsd: 10, taxType: 'GRAVABLE_16', isService: true, stock: 100 });
                          setShowProductModal(true);
                        }}
                        className="btn btn-accent"
                        style={{ padding: '10px 18px', fontSize: '0.84rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                      >
                        <Plus size={16} />
                        <span>+ Nuevo Producto / Servicio</span>
                      </button>
                    </div>
                  </div>

                  {/* Stats & Search Bar */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
                    <div style={{ background: '#FFFFFF', padding: '14px 18px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-subtle)' }}>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                        Total Ítems en Catálogo
                      </div>
                      <div style={{ fontSize: '1.35rem', fontWeight: 900, color: 'var(--c-primary)', marginTop: '2px' }}>
                        {storeProducts.length}
                      </div>
                    </div>

                    <div style={{ background: '#FFFFFF', padding: '14px 18px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-subtle)' }}>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                        Tasa Oficial del Día (VES)
                      </div>
                      <div style={{ fontSize: '1.35rem', fontWeight: 900, color: '#15803D', marginTop: '2px' }}>
                        1 USD = Bs. {config.vesExchangeRate?.toFixed(2)}
                      </div>
                    </div>

                    <div style={{ background: '#FFFFFF', padding: '14px 18px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                          Modo de Facturación
                        </div>
                        <div style={{ fontSize: '0.90rem', fontWeight: 800, color: 'var(--text-main)', marginTop: '2px' }}>
                          {billingMode === 'ITEMS' ? '🛒 Por Ítems del Catálogo' : '💵 Monto Libre Rápido'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setBillingMode('ITEMS');
                          setActiveTab('REGISTER_SALE');
                        }}
                        className="btn btn-secondary"
                        style={{ padding: '6px 12px', fontSize: '0.74rem' }}
                      >
                        Ir a Cobrar
                      </button>
                    </div>
                  </div>

                  {/* Search & Filter */}
                  <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <div style={{ position: 'relative', flex: '1 1 240px' }}>
                      <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-dim)' }} />
                      <input
                        type="text"
                        className="form-input"
                        placeholder="Buscar por nombre, código o categoría..."
                        value={productSearch}
                        onChange={(e) => setProductSearch(e.target.value)}
                        style={{ paddingLeft: '36px' }}
                      />
                      {productSearch && (
                        <button
                          onClick={() => setProductSearch('')}
                          style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-dim)' }}
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Products List / Table */}
                  {storeProducts.length === 0 ? (
                    <div className="glass-panel" style={{ padding: '48px 24px', textAlign: 'center', background: '#FFFFFF' }}>
                      <div style={{
                        width: '64px',
                        height: '64px',
                        borderRadius: '50%',
                        background: 'var(--c-secondary-soft)',
                        color: 'var(--c-primary)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        margin: '0 auto 16px'
                      }}>
                        <Package size={32} />
                      </div>
                      <h3 style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-main)', margin: '0 0 6px' }}>
                        Tu catálogo de productos está vacío
                      </h3>
                      <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', maxWidth: '420px', margin: '0 auto 20px', lineHeight: 1.5 }}>
                        Registra tus productos o servicios con su precio en dólares y tipo de IVA (16% o Exento) para facturar rápido en caja.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingProduct(null);
                          setProductForm({ code: '', name: '', category: 'Servicio', priceUsd: 10, taxType: 'GRAVABLE_16', isService: true, stock: 100 });
                          setShowProductModal(true);
                        }}
                        className="btn btn-primary"
                        style={{ padding: '10px 20px', fontSize: '0.86rem', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                      >
                        <Plus size={16} />
                        <span>+ Crear Primer Producto / Servicio</span>
                      </button>
                    </div>
                  ) : (
                    <div className="glass-panel" style={{ padding: '0', overflow: 'hidden', background: '#FFFFFF' }}>
                      <div className="custom-table-container">
                        <table className="custom-table" style={{ fontSize: '0.82rem' }}>
                          <thead>
                            <tr>
                              <th>Código</th>
                              <th>Producto / Servicio</th>
                              <th>Categoría</th>
                              <th>Precio USD</th>
                              <th>Ref. Bolívares (VES)</th>
                              <th>IVA Alícuota</th>
                              <th style={{ textAlign: 'right' }}>Acciones</th>
                            </tr>
                          </thead>
                          <tbody>
                            {storeProducts
                              .filter(p => !productSearch.trim() ||
                                p.name.toLowerCase().includes(productSearch.toLowerCase()) ||
                                (p.code && p.code.toLowerCase().includes(productSearch.toLowerCase())) ||
                                (p.category && p.category.toLowerCase().includes(productSearch.toLowerCase()))
                              )
                              .map(p => {
                                const pVes = ((parseFloat(p.priceUsd) || 0) * (config.vesExchangeRate || 1)).toFixed(2);
                                return (
                                  <tr key={p.id}>
                                    <td>
                                      <span style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                                        {p.code || 'S/C'}
                                      </span>
                                    </td>
                                    <td>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <div style={{
                                          width: '30px',
                                          height: '30px',
                                          borderRadius: '8px',
                                          background: p.isService ? '#EEF2FF' : '#FEF3C7',
                                          color: p.isService ? '#4F46E5' : '#D97706',
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'center',
                                          fontSize: '13px',
                                          flexShrink: 0
                                        }}>
                                          {p.isService ? '✂️' : '📦'}
                                        </div>
                                        <div>
                                          <strong style={{ color: 'var(--text-main)', fontSize: '0.88rem' }}>{p.name}</strong>
                                          <div style={{ fontSize: '0.70rem', color: 'var(--text-dim)' }}>
                                            {p.isService ? 'Servicio' : `Stock: ${p.stock ?? 'N/A'}`}
                                          </div>
                                        </div>
                                      </div>
                                    </td>
                                    <td>
                                      <span className="badge badge-accent" style={{ fontSize: '0.72rem' }}>
                                        {p.category || 'General'}
                                      </span>
                                    </td>
                                    <td>
                                      <strong style={{ color: 'var(--c-primary)', fontSize: '0.94rem' }}>
                                        ${parseFloat(p.priceUsd || 0).toFixed(2)}
                                      </strong>
                                    </td>
                                    <td>
                                      <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>
                                        Bs. {pVes}
                                      </span>
                                    </td>
                                    <td>
                                      <span style={{
                                        fontSize: '0.70rem',
                                        fontWeight: 800,
                                        padding: '3px 8px',
                                        borderRadius: '6px',
                                        background: p.taxType === 'EXENTO_0' ? '#E0F2FE' : '#DCFCE7',
                                        color: p.taxType === 'EXENTO_0' ? '#0369A1' : '#15803D'
                                      }}>
                                        {p.taxType === 'EXENTO_0' ? 'Exento (0%)' : 'Gravable (16%)'}
                                      </span>
                                    </td>
                                    <td style={{ textAlign: 'right' }}>
                                      <div style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                                        <button
                                          type="button"
                                          onClick={() => handleAddToCart(p)}
                                          className="btn btn-secondary"
                                          style={{ padding: '5px 10px', fontSize: '0.74rem' }}
                                          title="Agregar a la factura actual"
                                        >
                                          <ShoppingCart size={13} />
                                          <span style={{ marginLeft: '4px' }}>Cobrar</span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingProduct(p);
                                            setProductForm({
                                              code: p.code || '',
                                              name: p.name || '',
                                              category: p.category || 'Servicio',
                                              priceUsd: p.priceUsd || 10,
                                              taxType: p.taxType || 'GRAVABLE_16',
                                              isService: Boolean(p.isService),
                                              stock: p.stock ?? 100
                                            });
                                            setShowProductModal(true);
                                          }}
                                          className="btn btn-outline"
                                          style={{ padding: '5px 8px', fontSize: '0.74rem' }}
                                          title="Editar producto"
                                        >
                                          <Edit3 size={13} />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteProduct(p.id)}
                                          className="btn btn-outline"
                                          style={{ padding: '5px 8px', fontSize: '0.74rem', color: 'var(--c-rose)', borderColor: '#FECDD3' }}
                                          title="Eliminar producto"
                                        >
                                          <Trash2 size={13} />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* MODULE 5: ARQUEO Y CIERRE DE TURNO */}
              {activeTab === 'SHIFT_SUMMARY' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                  {/* Turno Header Card */}
                  <div className="glass-panel" style={{ padding: '22px 24px', background: 'linear-gradient(135deg, #F8FAFC 0%, #FFFFFF 100%)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                          <span className="badge badge-accent" style={{ fontWeight: 800 }}>TURNO EN CURSO</span>
                          <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                            Fecha: <strong>{todayDateStr}</strong>
                          </span>
                        </div>
                        <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--text-main)', margin: '0 0 4px' }}>
                          Cierre y Arqueo de Caja • {safeStore.name}
                        </h2>
                        <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', margin: 0 }}>
                          Cajero responsable: <strong style={{ color: 'var(--text-main)' }}>{cashierDisplayName}</strong> • Sede: {safeStore.city || 'Central'}
                        </p>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="btn btn-secondary"
                          style={{ padding: '9px 16px', fontSize: '0.82rem', display: 'inline-flex', alignItems: 'center', gap: '7px' }}
                        >
                          <Printer size={15} />
                          <span>Imprimir Arqueo</span>
                        </button>

                        {onLogout && (
                          <button
                            type="button"
                            onClick={onLogout}
                            className="btn btn-outline"
                            style={{ padding: '9px 16px', fontSize: '0.82rem', color: 'var(--c-rose)', borderColor: '#FECDD3', display: 'inline-flex', alignItems: 'center', gap: '7px' }}
                          >
                            <LogOut size={15} />
                            <span>Cerrar Turno</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 4 Key Metric Cards */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px' }}>
                    <div className="glass-panel" style={{ padding: '18px 20px', background: '#FFFFFF' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                          Ventas Procesadas
                        </span>
                        <span style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'var(--c-secondary-soft)', color: 'var(--c-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <Receipt size={17} />
                        </span>
                      </div>
                      <div style={{ fontSize: '1.65rem', fontWeight: 900, color: 'var(--text-main)', lineHeight: 1.1 }}>
                        {validStorePurchases.length}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '6px' }}>
                        {shiftUniqueClientsCount} clientes únicos fidelizados
                      </div>
                    </div>

                    <div className="glass-panel" style={{ padding: '18px 20px', background: '#FFFFFF' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                          Total Facturado USD
                        </span>
                        <span style={{ width: '32px', height: '32px', borderRadius: '8px', background: '#FEF3C7', color: '#B45309', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <DollarSign size={17} />
                        </span>
                      </div>
                      <div style={{ fontSize: '1.65rem', fontWeight: 900, color: 'var(--c-primary)', lineHeight: 1.1 }}>
                        ${shiftTotalUsd.toFixed(2)}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '6px' }}>
                        ≈ Bs. {shiftTotalVes.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                    </div>

                    <div className="glass-panel" style={{ padding: '18px 20px', background: '#FFFFFF' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                          Sellos & Canjes
                        </span>
                        <span style={{ width: '32px', height: '32px', borderRadius: '8px', background: '#DCFCE7', color: '#15803D', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <Sparkles size={17} />
                        </span>
                      </div>
                      <div style={{ fontSize: '1.65rem', fontWeight: 900, color: '#15803D', lineHeight: 1.1 }}>
                        {storeReportMetrics.rewardsClaimedCount} <span style={{ fontSize: '0.9rem', fontWeight: 700 }}>canjes</span>
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '6px' }}>
                        {storeReportMetrics.stampsCount} sellos acreditados en local
                      </div>
                    </div>

                    <div className="glass-panel" style={{ padding: '18px 20px', background: '#FFFFFF' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                          Tasa BCV del Turno
                        </span>
                        <span style={{ width: '32px', height: '32px', borderRadius: '8px', background: '#F8FAFC', color: 'var(--c-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <RefreshCw size={16} className={isFetchingRate ? 'spin-icon' : ''} />
                        </span>
                      </div>
                      <div style={{ fontSize: '1.4rem', fontWeight: 900, color: 'var(--text-main)', lineHeight: 1.1 }}>
                        {config.vesExchangeRate} <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--text-muted)' }}>VES/USD</span>
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '6px' }}>
                        {dolarRateInfo?.isFallback ? 'Tasa referencial' : 'Oficial Banco Central'}
                      </div>
                    </div>
                  </div>

                  {/* Gráficas de Ventas, Canjes y Retención */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: '16px' }}>
                    <BarChartCard
                      title="Ventas ($) y Canjes — Últimos 7 días"
                      subtitle="Comparativa diaria de facturación USD frente a sellos/canjes"
                      data={storeReportMetrics.barData}
                      primaryLabel="Ventas USD"
                      secondaryLabel="Sellos / Canjes"
                      showSecondary={true}
                      formatValue={(v) => `$${Number(v).toFixed(0)}`}
                    />

                    <DonutBreakdownCard
                      title="Actividad y Retención de Clientes"
                      subtitle="Sellos vs. premios canjeados y clientes recurrentes sin volver"
                      centerLabel="Registros"
                      segments={[
                        { label: 'Sellos acreditados', value: storeReportMetrics.stampsCount, color: '#70092B' },
                        { label: 'Premios canjeados', value: storeReportMetrics.rewardsClaimedCount, color: '#F5B700' },
                        { label: 'Recurrentes sin venir (≥10d)', value: storeReportMetrics.absentRecurrent.length, color: '#EF4444' }
                      ]}
                    />
                  </div>

                  {/* Clientes Recurrentes que no han venido */}
                  <div className="glass-panel" style={{ padding: '20px 22px', background: '#FFFFFF' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
                      <div>
                        <h3 style={{ fontSize: '0.98rem', fontWeight: 800, margin: '0 0 2px', color: 'var(--text-main)' }}>
                          Clientes Recurrentes que no han venido (≥10 días)
                        </h3>
                        <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>
                          Clientes frecuentes de este local que llevan tiempo sin registrar visita ni sello.
                        </p>
                      </div>
                      <span className="badge" style={{ background: storeReportMetrics.absentRecurrent.length > 0 ? '#FEE2E2' : '#DCFCE7', color: storeReportMetrics.absentRecurrent.length > 0 ? '#991B1B' : '#15803D', fontWeight: 800 }}>
                        {storeReportMetrics.absentRecurrent.length} por reactivar
                      </span>
                    </div>

                    {storeReportMetrics.absentRecurrent.length === 0 ? (
                      <div style={{ padding: '18px', textAlign: 'center', fontSize: '0.80rem', color: 'var(--text-muted)', background: 'var(--bg-surface-soft, #FDF7F9)', borderRadius: '10px' }}>
                        ¡Excelente! No tienes clientes recurrentes ausentes por más de 10 días.
                      </div>
                    ) : (
                      <div className="custom-table-container">
                        <table className="custom-table">
                          <thead>
                            <tr>
                              <th>Cliente</th>
                              <th>Visitas</th>
                              <th>Consumo Acum.</th>
                              <th>Última Visita</th>
                              <th>Ausencia</th>
                            </tr>
                          </thead>
                          <tbody>
                            {storeReportMetrics.absentRecurrent.slice(0, 8).map((c) => (
                              <tr key={c.id}>
                                <td style={{ fontWeight: 700 }}>{c.name}</td>
                                <td>{c.visits}</td>
                                <td style={{ fontWeight: 700, color: 'var(--c-primary)' }}>${c.totalSpentUsd.toFixed(2)}</td>
                                <td style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>{c.lastVisitDate}</td>
                                <td>
                                  <span style={{ fontSize: '0.72rem', fontWeight: 800, padding: '3px 8px', borderRadius: '99px', background: '#FEE2E2', color: '#991B1B' }}>
                                    {c.daysAbsent} días
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Today's Sales Table with Live Search */}
                  <div className="glass-panel" style={{ padding: '22px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
                      <div>
                        <h3 style={{ fontSize: '1.05rem', fontWeight: 800, margin: '0 0 3px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <Receipt size={17} color="var(--c-primary)" />
                          Detalle de Facturas & Ventas del Turno
                        </h3>
                        <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', margin: 0 }}>
                          Mostrando {filteredShiftPurchases.length} de {safeStorePurchases.length} operaciones registradas
                        </p>
                      </div>

                      <div style={{ position: 'relative', width: '280px', maxWidth: '100%' }}>
                        <Search size={15} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-dim)' }} />
                        <input
                          type="text"
                          value={shiftSearchQuery}
                          onChange={(e) => setShiftSearchQuery(e.target.value)}
                          placeholder="Buscar por cliente o factura..."
                          style={{
                            width: '100%',
                            padding: '8px 12px 8px 34px',
                            fontSize: '0.82rem',
                            borderRadius: 'var(--radius-sm)',
                            border: '1px solid var(--border-subtle)',
                            outline: 'none',
                            background: '#F8FAFC'
                          }}
                        />
                      </div>
                    </div>

                    {filteredShiftPurchases.length === 0 ? (
                      <div style={{ padding: '36px 20px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                        {shiftSearchQuery ? 'No se encontraron facturas con ese criterio de búsqueda.' : 'Aún no hay compras registradas en este turno.'}
                      </div>
                    ) : (
                      <div className="custom-table-container">
                        <table className="custom-table">
                          <thead>
                            <tr>
                              <th>Factura / Ref</th>
                              <th>Cliente</th>
                              <th>Fecha / Hora</th>
                              <th>Monto USD</th>
                              <th>Monto VES</th>
                              <th>Puntos</th>
                              <th>Estado</th>
                              <th>Acciones</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredShiftPurchases.map(p => {
                              const amt = p.netAmountUsd || p.amountUsd;
                              const vesAmt = amt * config.vesExchangeRate;
                              return (
                                <tr key={p.id}>
                                  <td><strong>{p.reference}</strong></td>
                                  <td>{p.clientName}</td>
                                  <td style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>{p.date}</td>
                                  <td><strong style={{ color: 'var(--c-primary)' }}>${amt.toFixed(2)}</strong></td>
                                  <td style={{ fontSize: '0.82rem' }}>Bs. {vesAmt.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                  <td>
                                    <span className="badge badge-accent">+{p.pointsEarned} pts</span>
                                  </td>
                                  <td>
                                    <span className={`badge ${p.status === 'VALIDADA' ? 'badge-emerald' :
                                        p.status === 'DEVUELTA' ? 'badge-rose' : 'badge-primary'
                                      }`}>
                                      {p.status}
                                    </span>
                                  </td>
                                  <td>
                                    <button
                                      type="button"
                                      onClick={() => setCompletedTicket({
                                        reference: p.reference,
                                        storeName: safeStore.name,
                                        clientName: p.clientName,
                                        amountUsd: p.amountUsd,
                                        discountUsd: p.discountUsd || 0,
                                        netAmountUsd: amt,
                                        pointsEarned: p.pointsEarned,
                                        date: p.date
                                      })}
                                      className="btn btn-secondary"
                                      style={{ padding: '4px 8px', fontSize: '0.74rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                      title="Reimprimir o ver ticket"
                                    >
                                      <Receipt size={12} />
                                      <span>Ticket</span>
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* MODULE: DIFUSIÓN Y PROMOCIONES PUSH A CLIENTES FIDELIZADOS */}
              {activeTab === 'PROMOTIONS' && (
                <div style={{ maxWidth: '980px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '24px' }}>

                  {/* Audience Banner */}
                  <div className="glass-panel" style={{
                    background: 'linear-gradient(135deg, #1E293B 0%, #0F172A 100%)',
                    color: '#FFFFFF',
                    padding: '24px 28px',
                    borderRadius: '24px',
                    border: '1px solid rgba(255,255,255,0.12)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '16px'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                      <div style={{
                        width: '54px',
                        height: '54px',
                        borderRadius: '16px',
                        background: '#70092B',
                        border: '1.5px solid #F5B700',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: '0 4px 14px rgba(112, 9, 43, 0.3)'
                      }}>
                        <Megaphone size={26} color="#FFFFFF" />
                      </div>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                          <h2 style={{ fontSize: '1.30rem', fontWeight: 900, margin: 0, color: '#FFFFFF' }}>
                            Promociones Push a tus Clientes
                          </h2>
                          <span style={{
                            fontSize: '0.66rem',
                            fontWeight: 800,
                            padding: '3px 8px',
                            borderRadius: '999px',
                            background: '#22C55E',
                            color: '#FFFFFF'
                          }}>
                            Segmentación Exclusiva
                          </span>
                        </div>
                        <p style={{ fontSize: '0.84rem', color: '#94A3B8', margin: 0 }}>
                          Envía anuncios, ofertas y avisos de sellos dobles. Llegará <strong>exclusivamente</strong> a los clientes que tienen tu tarjeta de sellos.
                        </p>
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                      {/* Clientes Fidelizados */}
                      <div style={{
                        background: 'rgba(255,255,255,0.08)',
                        border: '1px solid rgba(255,255,255,0.15)',
                        padding: '12px 20px',
                        borderRadius: '16px',
                        textAlign: 'center',
                        minWidth: '120px'
                      }}>
                        <div style={{ fontSize: '1.8rem', fontWeight: 900, color: '#F8FAFC', lineHeight: 1 }}>
                          {clientsWithStoreCard.length}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: '#94A3B8', fontWeight: 700, marginTop: '4px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                          Clientes Fidelizados
                        </div>
                      </div>

                      {/* Cupo Push Mensual */}
                      <div style={{
                        background: isMonthlyLimitReached ? 'rgba(239, 68, 68, 0.15)' : 'rgba(255,255,255,0.08)',
                        border: isMonthlyLimitReached ? '1.5px solid #EF4444' : '1px solid rgba(255,255,255,0.15)',
                        padding: '12px 20px',
                        borderRadius: '16px',
                        textAlign: 'center',
                        minWidth: '130px'
                      }}>
                        <div style={{ fontSize: '1.8rem', fontWeight: 900, color: isMonthlyLimitReached ? '#FCA5A5' : '#F8FAFC', lineHeight: 1 }}>
                          {currentMonthPushesCount} <span style={{ fontSize: '0.9rem', color: '#94A3B8', fontWeight: 700 }}>/ {monthlyLimit > 0 ? monthlyLimit : '∞'}</span>
                        </div>
                        <div style={{ fontSize: '0.72rem', color: isMonthlyLimitReached ? '#FCA5A5' : '#94A3B8', fontWeight: 700, marginTop: '4px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                          {isMonthlyLimitReached ? '⛔ Límite Mensual' : 'Envíos este Mes'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Alerta de Límite Mensual Alcanzado si aplica */}
                  {isMonthlyLimitReached && (
                    <div style={{
                      background: '#FEF2F2',
                      border: '1.5px solid #FCA5A5',
                      padding: '14px 18px',
                      borderRadius: '16px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px'
                    }}>
                      <AlertCircle size={22} color="#DC2626" style={{ flexShrink: 0 }} />
                      <div style={{ fontSize: '0.82rem', color: '#991B1B', lineHeight: 1.45 }}>
                        <strong>Límite mensual de difusiones push alcanzado:</strong> Tu local ha utilizado los <strong>{monthlyLimit}</strong> envíos permitidos para este mes calendario según las políticas comerciales configuradas por la administración. Podrás volver a enviar notificaciones push a partir del 1° del próximo mes.
                      </div>
                    </div>
                  )}

                  {/* Grid: Formulario + Vista Previa Móvil */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '24px' }}>

                    {/* Formulario de Creación */}
                    <div className="glass-panel" style={{ padding: '24px', background: '#FFFFFF', borderRadius: '20px' }}>
                      <h3 style={{ fontSize: '1.05rem', fontWeight: 800, margin: '0 0 16px', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Sparkles size={18} color="var(--c-primary)" />
                        <span>Redactar Notificación</span>
                      </h3>

                      <form onSubmit={handlePublishPromotion} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>

                        {/* Tipo de Promoción */}
                        <div>
                          <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: 'var(--text-main)', marginBottom: '6px' }}>
                            Tipo de Anuncio
                          </label>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
                            {[
                              { id: 'PROMO', label: '📢 Promo General' },
                              { id: 'DOBLE_SELLO', label: '⭐ Doble Sello Hoy' },
                              { id: 'DESCUENTO', label: '🏷️ Descuento Especial' },
                              { id: 'NUEVO_PREMIO', label: '🎁 Nuevo Premio' },
                            ].map((type) => (
                              <button
                                key={type.id}
                                type="button"
                                onClick={() => setPromoForm(prev => ({ ...prev, badgeType: type.id }))}
                                className={`btn btn-sm ${promoForm.badgeType === type.id ? 'btn-primary' : 'btn-secondary'}`}
                              >
                                {type.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Título */}
                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                            <label style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--text-main)' }}>
                              Título de la Notificación *
                            </label>
                            <span style={{ fontSize: '0.70rem', color: 'var(--text-muted)' }}>
                              {promoForm.title.length}/60
                            </span>
                          </div>
                          <input
                            type="text"
                            maxLength={60}
                            placeholder="Ej: ¡2x1 en cortes este fin de semana!"
                            value={promoForm.title}
                            onChange={(e) => setPromoForm(prev => ({ ...prev, title: e.target.value }))}
                            className="form-input"
                            style={{ width: '100%', padding: '10px 14px', borderRadius: '12px', fontSize: '0.86rem' }}
                            required
                          />
                        </div>

                        {/* Mensaje */}
                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                            <label style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--text-main)' }}>
                              Mensaje o Descripción *
                            </label>
                            <span style={{ fontSize: '0.70rem', color: 'var(--text-muted)' }}>
                              {promoForm.message.length}/160
                            </span>
                          </div>
                          <textarea
                            rows={3}
                            maxLength={160}
                            placeholder="Ej: Visítanos hoy con tu tarjeta de sellos y duplica tus visitas en cualquier servicio de la casa."
                            value={promoForm.message}
                            onChange={(e) => setPromoForm(prev => ({ ...prev, message: e.target.value }))}
                            className="form-input"
                            style={{ width: '100%', padding: '10px 14px', borderRadius: '12px', fontSize: '0.84rem', resize: 'none' }}
                            required
                          />
                        </div>

                        {/* Imagen opcional */}
                        <div>
                          <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: 'var(--text-main)', marginBottom: '6px' }}>
                            URL de Imagen / Banner (Opcional)
                          </label>
                          <input
                            type="url"
                            placeholder="https://images.unsplash.com/... o enlace de tu foto"
                            value={promoForm.imageUrl}
                            onChange={(e) => setPromoForm(prev => ({ ...prev, imageUrl: e.target.value }))}
                            className="form-input"
                            style={{ width: '100%', padding: '10px 14px', borderRadius: '12px', fontSize: '0.84rem' }}
                          />
                        </div>



                        {/* Límite de Personas a quien Enviar el Push */}
                        <div style={{ background: '#F8FAFC', padding: '14px', borderRadius: '14px', border: '1px solid var(--border-subtle)' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                            <label style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <BellRing size={15} color="var(--c-primary)" />
                              <span>Destinatarios de la Notificación Push</span>
                            </label>
                            <span style={{ fontSize: '0.70rem', color: promoForm.targetAudienceType === 'LIMITED' ? 'var(--c-primary)' : '#16A34A', fontWeight: 800 }}>
                              {promoForm.targetAudienceType === 'LIMITED' ? `Máx. ${promoForm.maxRecipients} clientes` : `Todos (${clientsWithStoreCard.length})`}
                            </span>
                          </div>

                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px', marginBottom: promoForm.targetAudienceType === 'LIMITED' ? '10px' : '0' }}>
                            <button
                              type="button"
                              onClick={() => setPromoForm(prev => ({ ...prev, targetAudienceType: 'ALL' }))}
                              className={`btn btn-sm ${promoForm.targetAudienceType !== 'LIMITED' ? 'btn-primary' : 'btn-secondary'}`}
                            >
                              👥 A todos mis fidelizados
                            </button>
                            <button
                              type="button"
                              onClick={() => setPromoForm(prev => ({ ...prev, targetAudienceType: 'LIMITED' }))}
                              className={`btn btn-sm ${promoForm.targetAudienceType === 'LIMITED' ? 'btn-primary' : 'btn-secondary'}`}
                            >
                              🎯 Limitar personas
                            </button>
                          </div>

                          {promoForm.targetAudienceType === 'LIMITED' && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', background: '#FFFFFF', padding: '8px 12px', borderRadius: '10px', border: '1px solid var(--border-subtle)' }}>
                              <label style={{ fontSize: '0.74rem', fontWeight: 800, color: 'var(--text-main)', whiteSpace: 'nowrap' }}>
                                Enviar push a máximo:
                              </label>
                              <input
                                type="number"
                                min="1"
                                max={maxRecipientsCap > 0 ? Math.min(clientsWithStoreCard.length, maxRecipientsCap) : clientsWithStoreCard.length}
                                value={promoForm.maxRecipients}
                                onChange={(e) => setPromoForm(prev => ({ ...prev, maxRecipients: Math.max(1, parseInt(e.target.value, 10) || 1) }))}
                                className="form-input"
                                style={{ width: '80px', padding: '6px 10px', borderRadius: '8px', fontSize: '0.86rem', fontWeight: 900, textAlign: 'center' }}
                              />
                              <span style={{ fontSize: '0.70rem', color: 'var(--text-muted)' }}>
                                personas de tu base ({clientsWithStoreCard.length} fidelizados)
                              </span>
                            </div>
                          )}

                          {maxRecipientsCap > 0 && (
                            <div style={{ fontSize: '0.68rem', color: '#B45309', marginTop: '6px', fontWeight: 700 }}>
                              🔒 Límite de la plataforma: máximo {maxRecipientsCap} destinatarios por envío.
                            </div>
                          )}
                        </div>

                        {/* Disponibilidad y Límite de Cupos */}
                        <div style={{ background: '#F8FAFC', padding: '14px', borderRadius: '14px', border: '1px solid var(--border-subtle)' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                            <label style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <Users size={15} color="var(--c-primary)" />
                              <span>Límite de Personas / Cupos Disponibles</span>
                            </label>
                            <span style={{ fontSize: '0.70rem', color: promoForm.isUnlimited ? '#16A34A' : 'var(--text-muted)', fontWeight: 800 }}>
                              {promoForm.isUnlimited ? '✨ Sin límite' : `${promoForm.totalStock} cupones máx.`}
                            </span>
                          </div>

                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px', marginBottom: promoForm.isUnlimited ? '0' : '10px' }}>
                            <button
                              type="button"
                              onClick={() => setPromoForm(prev => ({ ...prev, isUnlimited: false }))}
                              className={`btn btn-sm ${!promoForm.isUnlimited ? 'btn-primary' : 'btn-secondary'}`}
                            >
                              👥 Con límite de cupos
                            </button>
                            <button
                              type="button"
                              onClick={() => setPromoForm(prev => ({ ...prev, isUnlimited: true }))}
                              className={`btn btn-sm ${promoForm.isUnlimited ? 'btn-primary' : 'btn-secondary'}`}
                            >
                              ✨ Sin límite de personas
                            </button>
                          </div>

                          {!promoForm.isUnlimited && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', background: '#FFFFFF', padding: '8px 12px', borderRadius: '10px', border: '1px solid var(--border-subtle)' }}>
                              <label style={{ fontSize: '0.74rem', fontWeight: 800, color: 'var(--text-main)', whiteSpace: 'nowrap' }}>
                                Cantidad total:
                              </label>
                              <input
                                type="number"
                                min="1"
                                max="1000"
                                value={promoForm.totalStock}
                                onChange={(e) => setPromoForm(prev => ({ ...prev, totalStock: Math.max(1, parseInt(e.target.value, 10) || 1) }))}
                                className="form-input"
                                style={{ width: '80px', padding: '6px 10px', borderRadius: '8px', fontSize: '0.86rem', fontWeight: 900, textAlign: 'center' }}
                                required={!promoForm.isUnlimited}
                              />
                              <span style={{ fontSize: '0.70rem', color: 'var(--text-muted)' }}>
                                Se reducirá con cada cliente que lo tome hasta llegar a 0.
                              </span>
                            </div>
                          )}
                        </div>

                        {/* Vigencia y Fecha Límite */}
                        <div style={{ background: '#F8FAFC', padding: '14px', borderRadius: '14px', border: '1px solid var(--border-subtle)' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                            <label style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <Calendar size={15} color="var(--c-primary)" />
                              <span>Vigencia del Cupón</span>
                            </label>
                          </div>

                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px', marginBottom: '10px' }}>
                            <button
                              type="button"
                              onClick={() => setPromoForm(prev => ({ ...prev, validityType: 'UNTIL_DATE' }))}
                              className={`btn btn-sm ${promoForm.validityType === 'UNTIL_DATE' ? 'btn-primary' : 'btn-secondary'}`}
                            >
                              📅 Válido hasta la fecha
                            </button>
                            <button
                              type="button"
                              onClick={() => setPromoForm(prev => ({ ...prev, validityType: 'SINGLE_DAY' }))}
                              className={`btn btn-sm ${promoForm.validityType === 'SINGLE_DAY' ? 'btn-primary' : 'btn-secondary'}`}
                            >
                              ⚡ Solo por el día
                            </button>
                          </div>

                          <div>
                            <input
                              type="date"
                              min={new Date().toISOString().slice(0, 10)}
                              value={promoForm.validityDate}
                              onChange={(e) => setPromoForm(prev => ({ ...prev, validityDate: e.target.value }))}
                              className="form-input"
                              style={{ width: '100%', padding: '9px 12px', borderRadius: '10px', fontSize: '0.84rem', fontWeight: 800, background: '#FFFFFF' }}
                              required
                            />
                          </div>
                        </div>

                        {/* Botón de Enviar */}
                        <button
                          type="submit"
                          disabled={isSendingPromo || isMonthlyLimitReached || !promoForm.title.trim() || !promoForm.message.trim()}
                          className="btn btn-primary"
                          style={{ marginTop: '8px', width: '100%' }}
                        >
                          <Send size={16} />
                          <span>
                            {isSendingPromo
                              ? 'Disparando Cloud Function...'
                              : (isMonthlyLimitReached
                                ? '⛔ Límite mensual de envíos push alcanzado'
                                : `Enviar Push a mis ${promoForm.targetAudienceType === 'LIMITED' ? Math.min(promoForm.maxRecipients, clientsWithStoreCard.length) : clientsWithStoreCard.length} Clientes`)}
                          </span>
                        </button>
                      </form>
                    </div>

                    {/* Vista Previa Móvil (Smartphone Notification Mockup) */}
                    <div className="glass-panel" style={{ padding: '24px', background: '#FFFFFF', borderRadius: '20px', display: 'flex', flexDirection: 'column' }}>
                      <h3 style={{ fontSize: '1.05rem', fontWeight: 800, margin: '0 0 16px', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Eye size={18} color="var(--c-primary)" />
                        <span>Vista Previa en el Celular del Cliente</span>
                      </h3>

                      <div style={{
                        flex: 1,
                        background: '#0F172A',
                        borderRadius: '24px',
                        padding: '24px 16px',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        boxShadow: 'inset 0 2px 10px rgba(0,0,0,0.5)',
                        border: '4px solid #334155'
                      }}>
                        {/* Phone Status Bar */}
                        <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', color: '#94A3B8', fontSize: '0.68rem', fontWeight: 700, marginBottom: '20px', padding: '0 8px' }}>
                          <span>9:41</span>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            <span>5G</span>
                            <span>100%</span>
                          </div>
                        </div>

                        {/* Push Notification Card */}
                        <div style={{
                          width: '100%',
                          maxWidth: '320px',
                          background: 'rgba(255, 255, 255, 0.95)',
                          backdropFilter: 'blur(10px)',
                          borderRadius: '16px',
                          padding: '12px 14px',
                          boxShadow: '0 8px 24px rgba(0,0,0,0.3)',
                          border: '1px solid rgba(255,255,255,0.4)',
                          animation: 'fadeIn 0.2s ease'
                        }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <div style={{
                                width: '20px',
                                height: '20px',
                                borderRadius: '5px',
                                background: 'var(--c-primary)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: '#FFFFFF',
                                fontSize: '0.62rem',
                                fontWeight: 900
                              }}>
                                FC
                              </div>
                              <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#0F172A' }}>
                                {currentStoreObj.name}
                              </span>
                            </div>
                            <span style={{ fontSize: '0.62rem', color: '#64748B' }}>Ahora</span>
                          </div>

                          <div style={{ fontWeight: 800, fontSize: '0.84rem', color: '#0F172A', marginBottom: '3px' }}>
                            {promoForm.title.trim() || '📢 ¡Promoción especial en tienda!'}
                          </div>

                          <div style={{ fontSize: '0.76rem', color: '#334155', lineHeight: 1.35, marginBottom: promoForm.imageUrl ? '8px' : '0' }}>
                            {promoForm.message.trim() || 'Presenta tu tarjeta de fidelización en caja para aprovechar esta oferta exclusiva para clientes aliados.'}
                          </div>

                          {promoForm.imageUrl && (
                            <div style={{ width: '100%', height: '110px', borderRadius: '10px', overflow: 'hidden', marginTop: '6px' }}>
                              <img
                                src={promoForm.imageUrl}
                                alt="Banner promo"
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                onError={(e) => { e.target.style.display = 'none'; }}
                              />
                            </div>
                          )}
                          {/* Badge de Cupo y Vigencia en la Notificación */}
                          <div style={{
                            marginTop: '10px',
                            paddingTop: '8px',
                            borderTop: '1px dashed #CBD5E1',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            fontSize: '0.68rem',
                            fontWeight: 800,
                            flexWrap: 'wrap',
                            gap: '6px'
                          }}>
                            <span style={{ color: '#16A34A', display: 'flex', alignItems: 'center', gap: '3px' }}>
                              🎟️ {promoForm.isUnlimited ? 'Cupos ilimitados' : `${promoForm.totalStock} cupos disp.`}
                            </span>
                            <span style={{ color: '#64748B' }}>
                              {promoForm.validityType === 'SINGLE_DAY' ? `Solo el ${promoForm.validityDate}` : `Hasta el ${promoForm.validityDate}`}
                            </span>
                          </div>
                        </div>

                        <div style={{ marginTop: 'auto', paddingTop: '20px', color: '#64748B', fontSize: '0.68rem', textAlign: 'center' }}>
                          🔒 Se envía únicamente a los teléfonos con tu tarjeta activa.
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Historial de Promociones Enviadas y Gestión de Vencidas */}
                  <div className="glass-panel" style={{ padding: '24px', background: '#FFFFFF', borderRadius: '20px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <History size={20} color="var(--c-primary)" />
                        <div>
                          <h3 style={{ fontSize: '1.05rem', fontWeight: 800, margin: 0, color: 'var(--text-main)' }}>
                            Gestión de Promociones de {currentStoreObj.name}
                          </h3>
                          <p style={{ fontSize: '0.72rem', color: 'var(--text-muted)', margin: 0 }}>
                            Las promociones vigentes se muestran a tus clientes; al vencer su fecha o agotarse pasan automáticamente al historial.
                          </p>
                        </div>
                      </div>

                      {/* Selector de Pestañas: Activas vs Historial de Vencidas */}
                      <div className="tabs" style={{ marginBottom: 0 }}>
                        <button
                          type="button"
                          onClick={() => setPromoSubTab('ACTIVES')}
                          className={`tab-btn ${promoSubTab === 'ACTIVES' ? 'active' : ''}`}
                        >
                          <span>Activas ({activePromotionsList.length})</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setPromoSubTab('HISTORY')}
                          className={`tab-btn ${promoSubTab === 'HISTORY' ? 'active' : ''}`}
                        >
                          <span>Finalizadas ({expiredPromotionsList.length})</span>
                        </button>
                      </div>
                    </div>

                    {/* TAB 1: ACTIVAS */}
                    {promoSubTab === 'ACTIVES' && (
                      activePromotionsList.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '36px 16px', color: 'var(--text-muted)' }}>
                          <Megaphone size={34} style={{ opacity: 0.35, margin: '0 auto 8px' }} />
                          <p style={{ fontSize: '0.86rem', margin: 0, fontWeight: 700 }}>
                            No tienes promociones activas actualmente.
                          </p>
                          <p style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                            Redacta una promoción arriba para difundirla por push a tus clientes o revisa el historial de vencidas para reactivar una anterior.
                          </p>
                        </div>
                      ) : (
                        <div className="promo-table-wrapper">
                          <table className="promo-custom-table">
                            <thead>
                              <tr style={{ background: '#F8FAFC', borderBottom: '1.5px solid #EDE2D5' }}>
                                <th style={{ padding: '12px 14px', textAlign: 'left', fontSize: '0.72rem', fontWeight: 800, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.04em', width: '42%' }}>
                                  Promoción
                                </th>
                                <th style={{ padding: '12px 12px', textAlign: 'left', fontSize: '0.72rem', fontWeight: 800, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.04em', width: '20%' }}>
                                  Cupos & Stock
                                </th>
                                <th style={{ padding: '12px 12px', textAlign: 'left', fontSize: '0.72rem', fontWeight: 800, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.04em', width: '20%' }}>
                                  Vigencia & Difusión
                                </th>
                                <th style={{ padding: '12px 14px', textAlign: 'right', fontSize: '0.72rem', fontWeight: 800, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.04em', width: '18%' }}>
                                  Acciones
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {activePromotionsList.map((p) => {
                                const hoursSinceLast = p.lastPushSentAt ? (Date.now() - new Date(p.lastPushSentAt).getTime()) / (1000 * 60 * 60) : 999;
                                const isCooldownActive = hoursSinceLast < resendCooldownHours;
                                const hoursLeft = Math.ceil(resendCooldownHours - hoursSinceLast);
                                const remaining = p.remainingStock ?? p.totalStock;
                                const stockPercent = p.totalStock > 0 ? Math.min(100, Math.max(0, (remaining / p.totalStock) * 100)) : 100;

                                return (
                                  <tr key={p.id} className="promo-table-row" style={{ borderBottom: '1px solid #F1F5F9', transition: 'background 0.15s' }}>
                                    {/* Columna 1: Promoción */}
                                    <td style={{ padding: '12px 14px', verticalAlign: 'middle' }}>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '4px' }}>
                                        <span style={{
                                          padding: '2px 7px',
                                          borderRadius: '6px',
                                          fontSize: '0.66rem',
                                          fontWeight: 800,
                                          background: 'var(--c-secondary-soft, #F7EFE8)',
                                          color: 'var(--c-primary, #70092B)'
                                        }}>
                                          {p.badgeType || 'PROMO'}
                                        </span>
                                        <span style={{
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: '3px',
                                          padding: '2px 7px',
                                          borderRadius: '999px',
                                          fontSize: '0.66rem',
                                          fontWeight: 800,
                                          background: '#DCFCE7',
                                          color: '#15803D'
                                        }}>
                                          <Check size={10} />
                                          <span>Vigente</span>
                                        </span>
                                        <span style={{ fontSize: '0.72rem', color: '#94A3B8' }}>
                                          • {formatPromoDate(p.createdAt, p.timestamp)}
                                        </span>
                                      </div>
                                      <div style={{ fontWeight: 800, color: '#1E293B', fontSize: '0.88rem', lineHeight: 1.35 }}>
                                        {p.title}
                                      </div>
                                      {p.description && (
                                        <div style={{ fontSize: '0.75rem', color: '#64748B', marginTop: '2px', lineHeight: 1.3, maxWidth: '420px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                          {p.description}
                                        </div>
                                      )}
                                    </td>

                                    {/* Columna 2: Cupos y Reclamos */}
                                    <td style={{ padding: '12px 12px', verticalAlign: 'middle' }}>
                                      <div style={{
                                        fontWeight: 800,
                                        color: p.isUnlimited ? '#16A34A' : (remaining > 0 ? '#1E293B' : '#EF4444'),
                                        fontSize: '0.8rem',
                                        lineHeight: 1.3
                                      }}>
                                        {p.isUnlimited ? '✨ Sin límite' : `${remaining} / ${p.totalStock} restantes`}
                                      </div>
                                      {!p.isUnlimited && p.totalStock > 0 && (
                                        <div style={{ width: '100%', maxWidth: '110px', height: '4px', background: '#E2E8F0', borderRadius: '999px', margin: '4px 0', overflow: 'hidden' }}>
                                          <div style={{
                                            width: `${stockPercent}%`,
                                            height: '100%',
                                            background: remaining <= 2 ? '#EF4444' : '#16A34A',
                                            borderRadius: '999px'
                                          }} />
                                        </div>
                                      )}
                                      <div style={{ fontSize: '0.7rem', color: '#64748B' }}>
                                        {p.claimedCount || (p.claimedUserIds?.length || 0)} reclamados
                                      </div>
                                    </td>

                                    {/* Columna 3: Vigencia y Push */}
                                    <td style={{ padding: '12px 12px', verticalAlign: 'middle' }}>
                                      <div style={{ fontSize: '0.76rem', fontWeight: 800, color: '#15803D', lineHeight: 1.3 }}>
                                        {p.validityType === 'SINGLE_DAY' ? `⚡ Solo hoy (${p.validityDate || 'N/A'})` : `📅 Vence: ${p.validityDate || 'N/A'}`}
                                      </div>
                                      <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: '3px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                        <BellRing size={12} color="#70092B" />
                                        <span>
                                          {p.totalEnviados != null ? `${p.totalEnviados} enviados` : `${p.totalDestinatarios || 0} destinatarios`}
                                          {p.totalPushDispatches ? ` (${p.totalPushDispatches} push)` : ''}
                                        </span>
                                      </div>
                                    </td>

                                    {/* Columna 4: Acciones */}
                                    <td className="promo-actions-cell" style={{ padding: '12px 14px', verticalAlign: 'middle', textAlign: 'right' }}>
                                      <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '6px' }}>
                                        <button
                                          type="button"
                                          onClick={() => handleResendPush(p)}
                                          disabled={isSendingPromo || isMonthlyLimitReached || isCooldownActive}
                                          className="btn"
                                          style={{
                                            padding: '5px 9px',
                                            borderRadius: '8px',
                                            fontSize: '0.72rem',
                                            fontWeight: 800,
                                            background: isMonthlyLimitReached || isCooldownActive ? '#F1F5F9' : 'var(--c-secondary-soft, #F7EFE8)',
                                            color: isMonthlyLimitReached || isCooldownActive ? '#94A3B8' : 'var(--c-primary, #70092B)',
                                            border: isMonthlyLimitReached || isCooldownActive ? '1px solid #E2E8F0' : '1.5px solid var(--c-primary, #70092B)',
                                            cursor: isMonthlyLimitReached || isCooldownActive ? 'not-allowed' : 'pointer',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '4px',
                                            whiteSpace: 'nowrap'
                                          }}
                                          title={
                                            isMonthlyLimitReached
                                              ? 'Has alcanzado tu límite mensual de envíos push'
                                              : (isCooldownActive ? `Espera ${hoursLeft}h antes de reenviar esta misma promoción` : 'Volver a enviar notificación push a tus clientes')
                                          }
                                        >
                                          <BellRing size={12} />
                                          <span>
                                            {isCooldownActive ? `${hoursLeft}h` : ((p.totalPushDispatches || 1) > 1 ? `Reenviar (${p.totalPushDispatches})` : 'Reenviar')}
                                          </span>
                                        </button>

                                        <button
                                          type="button"
                                          onClick={() => handleExpirePromotion(p)}
                                          className="btn btn-secondary"
                                          style={{
                                            padding: '5px 9px',
                                            borderRadius: '8px',
                                            fontSize: '0.72rem',
                                            fontWeight: 800,
                                            color: '#DC2626',
                                            borderColor: '#FECDD3',
                                            background: '#FFFFFF',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '4px',
                                            whiteSpace: 'nowrap'
                                          }}
                                          title="Finalizar esta promoción antes de tiempo y moverla al historial"
                                        >
                                          <span>⏹ Finalizar</span>
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )
                    )}

                    {/* TAB 2: HISTORIAL DE PROMOCIONES VENCIDAS */}
                    {promoSubTab === 'HISTORY' && (
                      expiredPromotionsList.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '36px 16px', color: 'var(--text-muted)' }}>
                          <p style={{ fontSize: '0.86rem', margin: 0, fontWeight: 700 }}>
                            No hay promociones en el historial de vencidas todavía.
                          </p>
                          <p style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                            Cuando una promoción activa expire por fecha o se agote su cupo, se archivará aquí automáticamente con sus métricas.
                          </p>
                        </div>
                      ) : (
                        <div className="promo-table-wrapper">
                          <table className="promo-custom-table">
                            <thead>
                              <tr style={{ background: '#F8FAFC', borderBottom: '1.5px solid #EDE2D5' }}>
                                <th style={{ padding: '12px 14px', textAlign: 'left', fontSize: '0.72rem', fontWeight: 800, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.04em', width: '42%' }}>
                                  Promoción Histórica
                                </th>
                                <th style={{ padding: '12px 12px', textAlign: 'left', fontSize: '0.72rem', fontWeight: 800, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.04em', width: '20%' }}>
                                  Rendimiento / Cupones
                                </th>
                                <th style={{ padding: '12px 12px', textAlign: 'left', fontSize: '0.72rem', fontWeight: 800, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.04em', width: '20%' }}>
                                  Finalización & Difusión
                                </th>
                                <th style={{ padding: '12px 14px', textAlign: 'right', fontSize: '0.72rem', fontWeight: 800, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.04em', width: '18%' }}>
                                  Acciones
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {expiredPromotionsList.map((p) => {
                                const isAgotada = !p.isUnlimited && p.remainingStock !== undefined && p.remainingStock <= 0;
                                return (
                                  <tr key={p.id} className="promo-table-row" style={{ borderBottom: '1px solid #F1F5F9', background: '#F8FAFC', opacity: 0.88, transition: 'background 0.15s' }}>
                                    {/* Columna 1: Promoción */}
                                    <td style={{ padding: '12px 14px', verticalAlign: 'middle' }}>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '4px' }}>
                                        <span style={{
                                          padding: '2px 7px',
                                          borderRadius: '6px',
                                          fontSize: '0.66rem',
                                          fontWeight: 800,
                                          background: '#E2E8F0',
                                          color: '#475569'
                                        }}>
                                          {p.badgeType || 'PROMO'}
                                        </span>
                                        <span style={{
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: '3px',
                                          padding: '2px 7px',
                                          borderRadius: '999px',
                                          fontSize: '0.66rem',
                                          fontWeight: 800,
                                          background: '#FEE2E2',
                                          color: '#DC2626'
                                        }}>
                                          {isAgotada ? '⛔ Agotada' : '⌛ Finalizada'}
                                        </span>
                                        <span style={{ fontSize: '0.72rem', color: '#94A3B8' }}>
                                          • {formatPromoDate(p.createdAt, p.timestamp)}
                                        </span>
                                      </div>
                                      <div style={{ fontWeight: 800, color: '#1E293B', fontSize: '0.88rem', lineHeight: 1.35 }}>
                                        {p.title}
                                      </div>
                                      {p.description && (
                                        <div style={{ fontSize: '0.75rem', color: '#64748B', marginTop: '2px', lineHeight: 1.3, maxWidth: '420px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                          {p.description}
                                        </div>
                                      )}
                                    </td>

                                    {/* Columna 2: Cupones Tomados */}
                                    <td style={{ padding: '12px 12px', verticalAlign: 'middle' }}>
                                      <div style={{ fontWeight: 800, color: '#1E293B', fontSize: '0.8rem', lineHeight: 1.3 }}>
                                        {p.claimedCount || (p.claimedUserIds?.length || 0)} cupones tomados
                                      </div>
                                      <div style={{ fontSize: '0.7rem', color: '#64748B', marginTop: '2px' }}>
                                        {p.isUnlimited ? 'Cupos ilimitados' : `${p.totalStock} cupos emitidos`}
                                      </div>
                                    </td>

                                    {/* Columna 3: Fecha finalización y Push */}
                                    <td style={{ padding: '12px 12px', verticalAlign: 'middle' }}>
                                      <div style={{ fontSize: '0.76rem', fontWeight: 800, color: '#DC2626', lineHeight: 1.3 }}>
                                        ⌛ Finalizó: {p.validityDate || (p.expiredAt ? formatPromoDate(p.expiredAt) : 'Pasada')}
                                      </div>
                                      <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: '3px' }}>
                                        🔔 {p.totalPushDispatches || 1} difusión(es) {p.totalEnviados ? `(${p.totalEnviados} envíos)` : ''}
                                      </div>
                                    </td>

                                    {/* Columna 4: Acciones */}
                                    <td className="promo-actions-cell" style={{ padding: '12px 14px', verticalAlign: 'middle', textAlign: 'right' }}>
                                      <button
                                        type="button"
                                        onClick={() => handleReusePromotion(p)}
                                        className="btn btn-secondary"
                                        style={{
                                          padding: '6px 12px',
                                          borderRadius: '8px',
                                          fontSize: '0.74rem',
                                          fontWeight: 800,
                                          color: 'var(--c-primary, #70092B)',
                                          borderColor: 'var(--c-primary-soft, #EDE2D5)',
                                          background: '#FFFFFF',
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: '4px',
                                          whiteSpace: 'nowrap'
                                        }}
                                        title="Cargar estos datos en el formulario para volver a publicarla con nueva fecha"
                                      >
                                        <span>🔄 Reutilizar</span>
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )
                    )}
                  </div>

                </div>
              )}

              {/* MODULE 6: AFICHE Y CÓDIGO QR DE MOSTRADOR CON MASCOTA FIDELY */}
              {activeTab === 'QR_DISPLAY' && (
                <div style={{ maxWidth: '640px', margin: '0 auto' }}>
                  <StoreQrPrintStand
                    store={safeStore}
                    config={config}
                    isModal={false}
                  />
                </div>
              )}

              {/* MODULE 7: MEMBRESÍA & FACTURACIÓN FIDELY PRO */}
              {activeTab === 'MEMBERSHIP' && (
                <StoreSubscriptionPaywallView
                  store={currentStoreObj}
                  stores={stores}
                  config={config}
                  dolarRateInfo={dolarRateInfo}
                  onRefresh={() => {
                    const refreshed = stores.find(s => s.id === currentStoreObj?.id);
                    if (refreshed) setCurrentStoreObj(refreshed);
                  }}
                  onNotify={onNotify}
                  onLogout={onLogout}
                  isEmbedded={true}
                  onBack={() => {
                    setActiveTab('CHECKOUT');
                    setIsMobilePosMode(true);
                  }}
                />
              )}

              {/* MODULE 8: ESTRATEGA DE VENTAS & MARKETING CON DEEPSEEK IA */}
              {activeTab === 'AI_STRATEGIST' && (
                <AiSalesStrategistPanel
                  store={safeStore}
                  purchases={safeStorePurchases}
                  products={products.filter(p => !p.storeId || p.storeId === safeStore.id)}
                  clients={clientsWithStoreCard}
                  redemptions={safeStoreRedemptions}
                  onNotify={onNotify}
                />
              )}

              {/* MODULE 9: INFORMACIÓN, AYUDA, CÁLCULO DE % Y TÉRMINOS LEGALES */}
              {activeTab === 'HELP_LEGAL' && (() => {
                const effectivePct = Number(storeSubDetails?.commissionPercent ?? 4);
                const minStampUsd = parseFloat(safeStore.minPurchaseForStamp ?? safeStore.minPurchaseUsd ?? config?.minPurchaseUsd ?? 5) || 5;
                const stampsExample = Number(safeStore.stampsTarget || 6);
                const exampleTotalSpend = stampsExample * minStampUsd;
                const exampleCommission = exampleTotalSpend * (effectivePct / 100);
                const creditLimit = Number(storeSubDetails?.creditLimitUsd ?? config?.commissionCreditLimitUsd ?? 15);
                const supportWa = String(config?.supportWhatsapp || '584242098250').replace(/[^0-9]/g, '');

                return (
                  <div style={{ maxWidth: '860px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px', paddingBottom: '28px' }}>
                    {/* Cabecera */}
                    <div style={{
                      background: 'linear-gradient(135deg, #70092B 0%, #9C382A 100%)',
                      color: '#FFFFFF',
                      borderRadius: '18px',
                      padding: '22px 24px',
                      boxShadow: '0 8px 24px rgba(112, 9, 43, 0.16)'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                        <div>
                          <div style={{ fontSize: '0.72rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', opacity: 0.9 }}>
                            Centro de Información • {safeStore.name}
                          </div>
                          <h2 style={{ margin: '4px 0 6px', fontSize: '1.35rem', fontWeight: 900 }}>
                            Cómo funciona Fidely, Cálculo de Comisión y Términos de Uso
                          </h2>
                          <p style={{ margin: 0, fontSize: '0.84rem', opacity: 0.92, lineHeight: 1.45 }}>
                            Consulta las reglas de operación de tu comercio, la fórmula exacta de cobro por canje y el marco legal de la plataforma.
                          </p>
                        </div>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                          <a
                            href="/tutorial-tienda.html"
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                              padding: '8px 14px',
                              borderRadius: '10px',
                              background: 'rgba(255,255,255,0.18)',
                              color: '#FFFFFF',
                              fontWeight: 800,
                              fontSize: '0.78rem',
                              textDecoration: 'none',
                              border: '1px solid rgba(255,255,255,0.3)'
                            }}
                          >
                            <ExternalLink size={14} />
                            <span>Ver Tutorial Visual</span>
                          </a>
                          <a
                            href={`https://wa.me/${supportWa}?text=${encodeURIComponent(`Hola Soporte Fidely, te escribo desde la tienda "${safeStore.name}" (ID: ${safeStore.id}).`)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                              padding: '8px 14px',
                              borderRadius: '10px',
                              background: '#FFFFFF',
                              color: '#70092B',
                              fontWeight: 800,
                              fontSize: '0.78rem',
                              textDecoration: 'none'
                            }}
                          >
                            <Send size={14} />
                            <span>Contactar Soporte</span>
                          </a>
                        </div>
                      </div>
                    </div>

                    {/* 1. Cómo funciona */}
                    <div className="glass-panel" style={{ padding: '20px 22px', background: '#FFFFFF', borderRadius: '16px', border: '1px solid var(--border-subtle)' }}>
                      <h3 style={{ margin: '0 0 12px', fontSize: '1.02rem', fontWeight: 900, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Store size={18} color="#70092B" />
                        <span>1. ¿Cómo funciona Fidely Club en tu tienda?</span>
                      </h3>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
                        <div style={{ padding: '12px 14px', borderRadius: '12px', background: '#FAF8F5', border: '1px solid #EDE2D5' }}>
                          <div style={{ fontWeight: 800, fontSize: '0.82rem', color: '#70092B', marginBottom: '4px' }}>Paso 1: Configura tu Tarjeta</div>
                          <div style={{ fontSize: '0.77rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
                            Defines la meta de sellos ({stampsExample} sellos), tus premios y el consumo mínimo por sello (<strong>US${minStampUsd.toFixed(2)}</strong>). Una vez fijado el consumo mínimo, solo puede actualizarse 1 vez cada 2 meses vía Panel Admin.
                          </div>
                        </div>
                        <div style={{ padding: '12px 14px', borderRadius: '12px', background: '#FAF8F5', border: '1px solid #EDE2D5' }}>
                          <div style={{ fontWeight: 800, fontSize: '0.82rem', color: '#70092B', marginBottom: '4px' }}>Paso 2: Sella en Mostrador</div>
                          <div style={{ fontSize: '0.77rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
                            El cliente escanea tu <strong>QR de Mostrador</strong> o muestras tu cámara al QR del cliente tras validar que su compra cumple el monto mínimo.
                          </div>
                        </div>
                        <div style={{ padding: '12px 14px', borderRadius: '12px', background: '#FAF8F5', border: '1px solid #EDE2D5' }}>
                          <div style={{ fontWeight: 800, fontSize: '0.82rem', color: '#70092B', marginBottom: '4px' }}>Paso 3: Canje y Cero Costo Fijo</div>
                          <div style={{ fontSize: '0.77rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
                            No pagas mensualidades ni suscripciones fijas. Solo se genera comisión cuando un cliente completa su tarjeta y canjea un premio.
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* 2. Cómo se calcula el % de cobro */}
                    <div className="glass-panel" style={{ padding: '20px 22px', background: '#FFFFFF', borderRadius: '16px', border: '1px solid var(--border-subtle)' }}>
                      <h3 style={{ margin: '0 0 10px', fontSize: '1.02rem', fontWeight: 900, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Calculator size={18} color="#70092B" />
                        <span>2. ¿Cómo se calcula el % de cobro por canje de tarjeta?</span>
                      </h3>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
                        <span style={{ padding: '5px 12px', borderRadius: '99px', background: '#FDF2F4', border: '1px solid #FBCFE8', color: '#70092B', fontWeight: 800, fontSize: '0.78rem' }}>
                          Tu tarifa actual: {effectivePct}% por canje
                        </span>
                        <span style={{ padding: '5px 12px', borderRadius: '99px', background: '#EEF2FF', border: '1px solid #C7D2FE', color: '#3730A3', fontWeight: 800, fontSize: '0.78rem' }}>
                          Origen: {storeSubDetails?.commissionSource === 'STORE'
                            ? 'Tarifa personalizada de tienda'
                            : storeSubDetails?.commissionSource === 'CATEGORY'
                              ? `Rubro (${safeStore.category || 'Comercio'})`
                              : 'Tarifa base global'}
                        </span>
                        <span style={{ padding: '5px 12px', borderRadius: '99px', background: '#FEF3C7', border: '1px solid #FDE68A', color: '#92400E', fontWeight: 800, fontSize: '0.78rem' }}>
                          Tope de corte: US${creditLimit.toFixed(2)}
                        </span>
                      </div>

                      <div style={{ fontSize: '0.82rem', color: 'var(--text-main)', lineHeight: 1.55, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <div>
                          <strong>Fórmula:</strong> <code>Comisión = Consumo Acumulado de la Tarjeta × {effectivePct}%</code>
                        </div>
                        <ul style={{ margin: 0, paddingLeft: '18px', color: 'var(--text-muted)', fontSize: '0.79rem', lineHeight: 1.55 }}>
                          <li>
                            <strong>Con facturas registradas en caja:</strong> se suman los montos reales de las compras validadas asociadas a los sellos de esa tarjeta.
                          </li>
                          <li>
                            <strong>Sellos por QR sin monto de factura:</strong> cada sello se calcula multiplicando por el <strong>consumo mínimo por sello</strong> configurado por tu tienda (<strong>US${minStampUsd.toFixed(2)}</strong>).
                          </li>
                          <li>
                            <strong>Ejemplo con tus parámetros actuales:</strong> Si un cliente completa <strong>{stampsExample} sellos</strong> con el mínimo de <strong>US${minStampUsd.toFixed(2)}</strong> por visita, acumula <strong>US${exampleTotalSpend.toFixed(2)}</strong> en ventas y la comisión ({effectivePct}%) es de <strong>US${exampleCommission.toFixed(2)}</strong>.
                          </li>
                          <li>
                            <strong>Liquidación:</strong> Las comisiones se van sumando en tu <em>Estado de Cuenta</em>. Al alcanzar el tope de corte (<strong>US${creditLimit.toFixed(2)}</strong>), liquidas el saldo por Pago Móvil a tasa oficial BCV.
                          </li>
                        </ul>
                      </div>
                    </div>

                    {/* 3. Información Legal, Términos y Condiciones */}
                    <div className="glass-panel" style={{ padding: '20px 22px', background: '#FFFFFF', borderRadius: '16px', border: '1px solid var(--border-subtle)' }}>
                      <h3 style={{ margin: '0 0 12px', fontSize: '1.02rem', fontWeight: 900, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <ShieldCheck size={18} color="#70092B" />
                        <span>3. Información Legal, Términos y Condiciones de Uso</span>
                      </h3>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '0.78rem', color: 'var(--text-muted)', lineHeight: 1.55 }}>
                        <div>
                          <strong style={{ color: 'var(--text-main)' }}>a) Naturaleza del Servicio:</strong> Fidely Club / Conecta2 provee la infraestructura digital de tarjetas de fidelidad y terminal POS sin costo fijo mensual, aplicando únicamente la comisión porcentual vigente sobre los canjes completados.
                        </div>
                        <div>
                          <strong style={{ color: 'var(--text-main)' }}>b) Responsabilidad del Comercio:</strong> El comercio afiliado es responsable de definir con claridad sus premios, verificar en mostrador que cada compra cumpla el consumo mínimo antes de otorgar sellos y entregar el beneficio al cliente cuando complete su tarjeta.
                        </div>
                        <div>
                          <strong style={{ color: 'var(--text-main)' }}>c) Política de Consumo Mínimo:</strong> Una vez configurado el monto mínimo por sello, este queda bloqueado y solo podrá actualizarse <strong>1 vez cada 2 meses</strong> previa solicitud al Panel Administrativo, garantizando estabilidad de reglas para clientes y liquidaciones.
                        </div>
                        <div>
                          <strong style={{ color: 'var(--text-main)' }}>d) Auditoría y Prevención de Fraude:</strong> Todas las operaciones (sellos, compras, canjes y liquidaciones) quedan registradas con fecha, hora y usuario autorizador. Cualquier intento de manipulación, autoasignación o evasión de comisiones podrá resultar en la suspensión de la cuenta.
                        </div>
                        <div>
                          <strong style={{ color: 'var(--text-main)' }}>e) Privacidad y Protección de Datos:</strong> La información de clientes registrada en la red Fidely Club es de uso exclusivo para la gestión de fidelización y notificaciones autorizadas; queda prohibida su comercialización o cesión a terceros.
                        </div>
                        <div>
                          <strong style={{ color: 'var(--text-main)' }}>f) Pagos y Verificación:</strong> Los reportes de Pago Móvil para liquidar comisiones deben incluir referencia válida y quedan sujetos a verificación administrativa antes de restablecer el límite operativo.
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}



            </div> {/* End pos-workspace-content */}
          </div> {/* End pos-main-workspace */}
        </>
      )}

      {/* MODAL: TICKET DE COMPRA */}
      {completedTicket && (
        <div className="modal-overlay" onClick={() => setCompletedTicket(null)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '400px', padding: '22px' }}>
            <div style={{ textAlign: 'center', borderBottom: '1px dashed var(--border-subtle)', paddingBottom: '14px', marginBottom: '14px' }}>
              <div style={{
                width: '46px',
                height: '46px',
                borderRadius: '50%',
                background: 'var(--c-accent)',
                color: '#080018',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 8px',
                boxShadow: '0 2px 10px var(--c-accent-glow)'
              }}>
                <CheckCircle2 size={26} />
              </div>
              <h3 style={{ fontSize: '1.2rem', fontWeight: 800 }}>¡Venta & Sello Procesados!</h3>
              <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Comprobante fidely CLUB</p>
            </div>

            <div style={{ fontSize: '0.85rem', display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '18px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Local Comercial:</span>
                <strong>{completedTicket.storeName}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Factura / Ref:</span>
                <strong style={{ fontFamily: 'monospace' }}>{completedTicket.reference}</strong>
              </div>
              {completedTicket.controlNumber && (
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>N° de Control:</span>
                  <strong style={{ fontFamily: 'monospace', color: 'var(--c-primary)' }}>{completedTicket.controlNumber}</strong>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Cliente:</span>
                <strong>{completedTicket.clientName} {completedTicket.clientDocId ? `(${completedTicket.clientDocId})` : ''}</strong>
              </div>

              {/* Items Breakdown if available */}
              {completedTicket.items && completedTicket.items.length > 0 && (
                <div style={{ borderTop: '1px solid var(--border-subtle)', borderBottom: '1px solid var(--border-subtle)', padding: '8px 0', margin: '4px 0' }}>
                  <div style={{ fontSize: '0.72rem', textTransform: 'uppercase', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '6px' }}>
                    Renglones Facturados ({completedTicket.items.length})
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '110px', overflowY: 'auto' }}>
                    {completedTicket.items.map((it, idx) => (
                      <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem' }}>
                        <span>{it.quantity}x {it.name} <span style={{ fontSize: '0.68rem', color: it.taxType === 'EXENTO_0' ? '#0369A1' : '#15803D' }}>({it.taxType === 'EXENTO_0' ? 'Exento' : '16%'})</span></span>
                        <strong>${((parseFloat(it.priceUsd) || 0) * (parseInt(it.quantity) || 1)).toFixed(2)}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Fiscal Breakdown */}
              {completedTicket.taxBreakdown && (
                <div style={{ fontSize: '0.78rem', display: 'flex', flexDirection: 'column', gap: '3px', color: 'var(--text-muted)' }}>
                  {completedTicket.taxBreakdown.taxableBase16Usd > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Base Imponible (16% IVA):</span>
                      <span>${completedTicket.taxBreakdown.taxableBase16Usd.toFixed(2)}</span>
                    </div>
                  )}
                  {completedTicket.taxBreakdown.exemptTotalUsd > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#0369A1' }}>
                      <span>Ventas Exentas (0% IVA):</span>
                      <span>${completedTicket.taxBreakdown.exemptTotalUsd.toFixed(2)}</span>
                    </div>
                  )}
                  {completedTicket.taxBreakdown.tax16Usd > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#15803D' }}>
                      <span>IVA Determinado (16% Incluido en Total):</span>
                      <span>${completedTicket.taxBreakdown.tax16Usd.toFixed(2)}</span>
                    </div>
                  )}
                </div>
              )}

              {completedTicket.discountAppliedUsd > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', color: '#15803D', fontWeight: 700 }}>
                  <span>Saldo / Cupón Aplicado:</span>
                  <span>-US${completedTicket.discountAppliedUsd.toFixed(2)} (-{completedTicket.discountAppliedPts} pts)</span>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1.5px solid var(--border-subtle)', paddingTop: '8px' }}>
                <span style={{ fontWeight: 800 }}>Total Liquidado:</span>
                <div style={{ textAlign: 'right' }}>
                  <strong style={{ fontSize: '1.15rem', color: 'var(--c-primary)' }}>
                    US${(completedTicket.netAmountUsd || completedTicket.amountUsd).toFixed(2)}
                  </strong>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 700 }}>
                    Bs. {((completedTicket.netAmountUsd || completedTicket.amountUsd) * config.vesExchangeRate).toFixed(2)} VES
                  </div>
                </div>
              </div>

              {/* Payment Methods Breakdown if recorded */}
              {completedTicket.payments && Object.values(completedTicket.payments).some(v => Boolean(v && v !== '0')) && (
                <div style={{ background: '#F8FAFC', padding: '6px 10px', borderRadius: '6px', fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                  <strong>Formas de Cobro: </strong>
                  {[
                    completedTicket.payments.cashUsd > 0 ? `Efectivo $${completedTicket.payments.cashUsd}` : null,
                    completedTicket.payments.cashVes > 0 ? `Efectivo Bs. ${completedTicket.payments.cashVes}` : null,
                    completedTicket.payments.posDebitVes > 0 ? `Punto Débito Bs. ${completedTicket.payments.posDebitVes}` : null,
                    completedTicket.payments.pagoMovilVes > 0 ? `Pago Móvil Bs. ${completedTicket.payments.pagoMovilVes} (Ref: ${completedTicket.payments.pagoMovilRef || 'N/A'})` : null,
                    completedTicket.payments.zelleUsd > 0 ? `Zelle $${completedTicket.payments.zelleUsd} (Ref: ${completedTicket.payments.zelleRef || 'N/A'})` : null,
                    completedTicket.payments.transferVes > 0 ? `Transferencia Bs. ${completedTicket.payments.transferVes}` : null
                  ].filter(Boolean).join(' • ')}
                </div>
              )}

              <div style={{
                background: '#FDF2F4',
                border: '1.5px solid #F3D0D8',
                color: '#70092B',
                padding: '10px 14px',
                borderRadius: '14px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginTop: '6px'
              }}>
                <span style={{ fontWeight: 800 }}>Sellos en esta Compra:</span>
                <strong style={{ fontSize: '1.1rem' }}>
                  {(completedTicket.stampEarned ?? (completedTicket.pointsEarned > 0 ? 1 : 0)) > 0
                    ? '+1 Sello'
                    : '0 Sellos'}
                </strong>
              </div>

              {completedTicket.newStampsCount !== undefined && (
                <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: '6px', fontSize: '0.84rem' }}>
                  <span style={{ color: 'var(--text-muted)' }}>
                    Tarjeta en {completedTicket.storeName.replace('Sucursal ', '')}:
                  </span>
                  <strong style={{ color: '#70092B' }}>
                    {completedTicket.newStampsCount} / {completedTicket.stampsTarget || 6} sellos
                    {completedTicket.newStampsCount >= (completedTicket.stampsTarget || 6) ? ' 🎉' : ''}
                  </strong>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                onClick={() => window.print()}
                className="btn btn-secondary"
                style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
              >
                <Printer size={15} />
                <span>Imprimir Ticket</span>
              </button>
              <button
                type="button"
                onClick={() => setCompletedTicket(null)}
                className="btn btn-primary"
                style={{ flex: 1 }}
              >
                <span>Listo</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ÍTEM LIBRE / CONCEPTO MANUAL */}
      {showQuickItemModal && (
        <div className="modal-overlay" onClick={() => setShowQuickItemModal(false)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '420px', padding: '22px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 style={{ fontSize: '1.1rem', fontWeight: 800, margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Plus size={18} color="var(--c-primary)" />
                Agregar Ítem Libre a la Factura
              </h3>
              <button onClick={() => setShowQuickItemModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleAddQuickItem}>
              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">Descripción o Concepto *</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Ej. Servicio Extra, Tratamiento Capilar Especial"
                  value={quickItemForm.name}
                  onChange={(e) => setQuickItemForm({ ...quickItemForm, name: e.target.value })}
                  required
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '10px', marginBottom: '12px' }}>
                <div className="form-group">
                  <label className="form-label">Precio Unitario PVP (USD $ - IVA incluido) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.1"
                    className="form-input"
                    placeholder="Ej. 1.00"
                    value={quickItemForm.priceUsd}
                    onChange={(e) => setQuickItemForm({ ...quickItemForm, priceUsd: e.target.value })}
                    required
                  />
                  {quickItemForm.priceUsd > 0 && (
                    <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                      ≈ Bs. {(parseFloat(quickItemForm.priceUsd) * (config.vesExchangeRate || 1)).toFixed(2)} (IVA ya incluido)
                    </div>
                  )}
                </div>

                <div className="form-group">
                  <label className="form-label">Cantidad</label>
                  <input
                    type="number"
                    min="1"
                    className="form-input"
                    value={quickItemForm.quantity}
                    onChange={(e) => setQuickItemForm({ ...quickItemForm, quantity: e.target.value })}
                    required
                  />
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: '16px' }}>
                <label className="form-label">Condición Fiscal / IVA *</label>
                <select
                  className="form-input"
                  value={quickItemForm.taxType}
                  onChange={(e) => setQuickItemForm({ ...quickItemForm, taxType: e.target.value })}
                >
                  <option value="GRAVABLE_16">Gravable con IVA General (16%)</option>
                  <option value="EXENTO_0">Exento / Exonerado (0% IVA)</option>
                </select>
              </div>

              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => setShowQuickItemModal(false)}
                  className="btn btn-secondary"
                  style={{ flex: 1 }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-accent"
                  style={{ flex: 1 }}
                >
                  + Agregar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: COBRO MIXTO MULTIMONEDA (SPLIT PAYMENTS EN $ Y BS.) */}
      {/* MODAL: COBRO MULTIMONEDA */}
      {showSplitPaymentModal && (() => {
        const isMethodEnabled = (methodKey) => {
          if (selectedPaymentMethod === 'MIXED') {
            return mixedActiveMethods.includes(methodKey);
          }
          return selectedPaymentMethod === methodKey;
        };

        const handleSelectSingleMethod = (methodKey) => {
          setSelectedPaymentMethod(methodKey);
          setMixedActiveMethods([methodKey]);

          const isUsdMethod = methodKey === 'cashUsd' || methodKey === 'zelleUsd';
          const fullAmount = isUsdMethod ? netAmountUsd.toFixed(2) : netAmountVes.toFixed(2);

          setPaymentBreakdown({
            cashUsd: methodKey === 'cashUsd' ? fullAmount : '',
            cashVes: methodKey === 'cashVes' ? fullAmount : '',
            posDebitVes: methodKey === 'posDebitVes' ? fullAmount : '',
            pagoMovilVes: methodKey === 'pagoMovilVes' ? fullAmount : '',
            pagoMovilRef: '',
            zelleUsd: methodKey === 'zelleUsd' ? fullAmount : '',
            zelleRef: '',
            transferVes: methodKey === 'transferVes' ? fullAmount : '',
            transferRef: ''
          });
        };

        const handleToggleMixedMethod = (methodKey) => {
          let nextList;
          if (mixedActiveMethods.includes(methodKey)) {
            if (mixedActiveMethods.length === 1) return; // Mantener al menos uno activo
            nextList = mixedActiveMethods.filter(k => k !== methodKey);
            setPaymentBreakdown(prev => ({
              ...prev,
              [methodKey]: '',
              ...(methodKey === 'pagoMovilVes' ? { pagoMovilRef: '' } : {}),
              ...(methodKey === 'zelleUsd' ? { zelleRef: '' } : {}),
              ...(methodKey === 'transferVes' ? { transferRef: '' } : {})
            }));
          } else {
            nextList = [...mixedActiveMethods, methodKey];
          }
          setMixedActiveMethods(nextList);
        };

        return (
          <div className="modal-overlay" onClick={() => setShowSplitPaymentModal(false)}>
            <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '560px', padding: '24px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                <div>
                  <h3 style={{ fontSize: '1.18rem', fontWeight: 800, margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Wallet size={20} color="var(--c-primary)" />
                    Cobro y Método de Pago
                  </h3>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                    Tasa BCV del día: <strong>1 USD = {config.vesExchangeRate} VES</strong>
                  </div>
                </div>
                <button onClick={() => setShowSplitPaymentModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                  <X size={20} />
                </button>
              </div>

              {/* Total to Pay Banner */}
              <div style={{
                background: 'linear-gradient(135deg, #F8FAFC 0%, #FFFFFF 100%)',
                border: '2px solid var(--c-primary)',
                borderRadius: 'var(--radius-md)',
                padding: '14px 18px',
                marginBottom: '14px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
              }}>
                <div>
                  <span style={{ fontSize: '0.72rem', textTransform: 'uppercase', fontWeight: 800, color: 'var(--text-muted)' }}>
                    Total Neto a Cobrar
                  </span>
                  <div style={{ fontSize: '1.45rem', fontWeight: 900, color: 'var(--c-primary)' }}>
                    US${netAmountUsd.toFixed(2)}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <span style={{ fontSize: '0.72rem', textTransform: 'uppercase', fontWeight: 800, color: 'var(--text-muted)' }}>
                    Equivalente en Bolívares
                  </span>
                  <div style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-main)' }}>
                    Bs. {netAmountVes.toFixed(2)} VES
                  </div>
                </div>
              </div>

              {/* Selector de Método de Pago */}
              <div style={{ marginBottom: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <label style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--text-main)' }}>
                    Selecciona el Método de Pago:
                  </label>
                  <span style={{ fontSize: '0.70rem', color: 'var(--text-muted)' }}>
                    Solo se habilitará el campo que selecciones
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px', marginBottom: '6px' }}>
                  <button
                    type="button"
                    onClick={() => handleSelectSingleMethod('cashUsd')}
                    style={{
                      padding: '8px 6px',
                      borderRadius: '8px',
                      border: selectedPaymentMethod === 'cashUsd' ? '2px solid var(--c-primary)' : '1px solid #E5E7EB',
                      background: selectedPaymentMethod === 'cashUsd' ? '#FDF2F4' : '#FFFFFF',
                      color: selectedPaymentMethod === 'cashUsd' ? 'var(--c-primary)' : 'var(--text-main)',
                      fontWeight: selectedPaymentMethod === 'cashUsd' ? 800 : 600,
                      fontSize: '0.76rem',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '2px',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <span style={{ fontSize: '1rem' }}>💵</span>
                    <span>Efectivo ($)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSelectSingleMethod('cashVes')}
                    style={{
                      padding: '8px 6px',
                      borderRadius: '8px',
                      border: selectedPaymentMethod === 'cashVes' ? '2px solid var(--c-primary)' : '1px solid #E5E7EB',
                      background: selectedPaymentMethod === 'cashVes' ? '#FDF2F4' : '#FFFFFF',
                      color: selectedPaymentMethod === 'cashVes' ? 'var(--c-primary)' : 'var(--text-main)',
                      fontWeight: selectedPaymentMethod === 'cashVes' ? 800 : 600,
                      fontSize: '0.76rem',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '2px',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <span style={{ fontSize: '1rem' }}>🇻🇪</span>
                    <span>Efectivo (Bs.)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSelectSingleMethod('posDebitVes')}
                    style={{
                      padding: '8px 6px',
                      borderRadius: '8px',
                      border: selectedPaymentMethod === 'posDebitVes' ? '2px solid var(--c-primary)' : '1px solid #E5E7EB',
                      background: selectedPaymentMethod === 'posDebitVes' ? '#FDF2F4' : '#FFFFFF',
                      color: selectedPaymentMethod === 'posDebitVes' ? 'var(--c-primary)' : 'var(--text-main)',
                      fontWeight: selectedPaymentMethod === 'posDebitVes' ? 800 : 600,
                      fontSize: '0.76rem',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '2px',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <span style={{ fontSize: '1rem' }}>💳</span>
                    <span>Punto de Venta</span>
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                  <button
                    type="button"
                    onClick={() => handleSelectSingleMethod('pagoMovilVes')}
                    style={{
                      padding: '8px 6px',
                      borderRadius: '8px',
                      border: selectedPaymentMethod === 'pagoMovilVes' ? '2px solid var(--c-primary)' : '1px solid #E5E7EB',
                      background: selectedPaymentMethod === 'pagoMovilVes' ? '#FDF2F4' : '#FFFFFF',
                      color: selectedPaymentMethod === 'pagoMovilVes' ? 'var(--c-primary)' : 'var(--text-main)',
                      fontWeight: selectedPaymentMethod === 'pagoMovilVes' ? 800 : 600,
                      fontSize: '0.76rem',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '2px',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <span style={{ fontSize: '1rem' }}>📱</span>
                    <span>Pago Móvil</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSelectSingleMethod('zelleUsd')}
                    style={{
                      padding: '8px 6px',
                      borderRadius: '8px',
                      border: selectedPaymentMethod === 'zelleUsd' ? '2px solid var(--c-primary)' : '1px solid #E5E7EB',
                      background: selectedPaymentMethod === 'zelleUsd' ? '#FDF2F4' : '#FFFFFF',
                      color: selectedPaymentMethod === 'zelleUsd' ? 'var(--c-primary)' : 'var(--text-main)',
                      fontWeight: selectedPaymentMethod === 'zelleUsd' ? 800 : 600,
                      fontSize: '0.76rem',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '2px',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <span style={{ fontSize: '1rem' }}>🌐</span>
                    <span>Zelle ($)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPaymentMethod('MIXED');
                      if (mixedActiveMethods.length === 0) {
                        setMixedActiveMethods(['cashUsd', 'pagoMovilVes']);
                      }
                    }}
                    style={{
                      padding: '8px 6px',
                      borderRadius: '8px',
                      border: selectedPaymentMethod === 'MIXED' ? '2px solid var(--c-primary)' : '1px dashed #D1D5DB',
                      background: selectedPaymentMethod === 'MIXED' ? '#FDF2F4' : '#FFFFFF',
                      color: selectedPaymentMethod === 'MIXED' ? 'var(--c-primary)' : 'var(--text-muted)',
                      fontWeight: selectedPaymentMethod === 'MIXED' ? 800 : 600,
                      fontSize: '0.76rem',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '2px',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <span style={{ fontSize: '1rem' }}>🔀</span>
                    <span>Pago Dividido</span>
                  </button>
                </div>
              </div>

              {selectedPaymentMethod === 'MIXED' && (
                <div style={{ background: '#FFFBEB', border: '1px solid #FDE68A', padding: '8px 12px', borderRadius: '6px', fontSize: '0.74rem', color: '#92400E', marginBottom: '12px' }}>
                  💡 <strong>Modo Dividido:</strong> Marca las casillas de los métodos que vas a recibir para habilitar sus campos de monto.
                </div>
              )}

              {/* Form Fields: Only enabled for the selected method */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '280px', overflowY: 'auto', paddingRight: '4px', marginBottom: '14px' }}>

                {/* 1. Efectivo USD */}
                {(() => {
                  const isEnabled = isMethodEnabled('cashUsd');
                  return (
                    <div style={{
                      background: isEnabled ? '#FFFFFF' : '#F9FAFB',
                      padding: '9px 12px',
                      borderRadius: '8px',
                      border: isEnabled ? '1.5px solid var(--c-primary)' : '1px solid #E5E7EB',
                      opacity: isEnabled ? 1 : 0.60,
                      transition: 'all 0.15s ease'
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <label
                          onClick={() => {
                            if (selectedPaymentMethod === 'MIXED') handleToggleMixedMethod('cashUsd');
                            else handleSelectSingleMethod('cashUsd');
                          }}
                          style={{ fontSize: '0.80rem', fontWeight: 800, color: isEnabled ? 'var(--text-main)' : 'var(--text-muted)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
                        >
                          {selectedPaymentMethod === 'MIXED' && (
                            <input
                              type="checkbox"
                              checked={isEnabled}
                              onChange={() => handleToggleMixedMethod('cashUsd')}
                              style={{ cursor: 'pointer' }}
                            />
                          )}
                          <span>💵 Efectivo en Dólares (USD $)</span>
                          {!isEnabled && (
                            <span style={{ fontSize: '0.64rem', color: '#9CA3AF', background: '#E5E7EB', padding: '1px 5px', borderRadius: '4px', fontWeight: 600 }}>
                              Deshabilitado
                            </span>
                          )}
                        </label>
                        {isEnabled && (
                          <button
                            type="button"
                            onClick={() => setPaymentBreakdown(prev => ({ ...prev, cashUsd: netAmountUsd.toFixed(2) }))}
                            style={{ background: 'none', border: 'none', color: 'var(--c-primary)', fontSize: '0.70rem', fontWeight: 700, cursor: 'pointer' }}
                          >
                            100% Cobro Completo
                          </button>
                        )}
                      </div>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        disabled={!isEnabled}
                        placeholder={isEnabled ? "0.00" : "Selecciona este método para habilitar"}
                        value={paymentBreakdown.cashUsd}
                        onChange={(e) => setPaymentBreakdown({ ...paymentBreakdown, cashUsd: e.target.value })}
                        className="form-input"
                        style={{
                          padding: '6px 10px',
                          fontSize: '0.90rem',
                          fontWeight: 700,
                          background: isEnabled ? '#FFFFFF' : '#F3F4F6',
                          cursor: isEnabled ? 'text' : 'not-allowed'
                        }}
                      />
                    </div>
                  );
                })()}

                {/* 2. Efectivo VES */}
                {(() => {
                  const isEnabled = isMethodEnabled('cashVes');
                  return (
                    <div style={{
                      background: isEnabled ? '#FFFFFF' : '#F9FAFB',
                      padding: '9px 12px',
                      borderRadius: '8px',
                      border: isEnabled ? '1.5px solid var(--c-primary)' : '1px solid #E5E7EB',
                      opacity: isEnabled ? 1 : 0.60,
                      transition: 'all 0.15s ease'
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <label
                          onClick={() => {
                            if (selectedPaymentMethod === 'MIXED') handleToggleMixedMethod('cashVes');
                            else handleSelectSingleMethod('cashVes');
                          }}
                          style={{ fontSize: '0.80rem', fontWeight: 800, color: isEnabled ? 'var(--text-main)' : 'var(--text-muted)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
                        >
                          {selectedPaymentMethod === 'MIXED' && (
                            <input
                              type="checkbox"
                              checked={isEnabled}
                              onChange={() => handleToggleMixedMethod('cashVes')}
                              style={{ cursor: 'pointer' }}
                            />
                          )}
                          <span>🇻🇪 Efectivo en Bolívares (VES Bs.)</span>
                          {!isEnabled && (
                            <span style={{ fontSize: '0.64rem', color: '#9CA3AF', background: '#E5E7EB', padding: '1px 5px', borderRadius: '4px', fontWeight: 600 }}>
                              Deshabilitado
                            </span>
                          )}
                        </label>
                        {isEnabled && (
                          <button
                            type="button"
                            onClick={() => setPaymentBreakdown(prev => ({ ...prev, cashVes: netAmountVes.toFixed(2) }))}
                            style={{ background: 'none', border: 'none', color: 'var(--c-primary)', fontSize: '0.70rem', fontWeight: 700, cursor: 'pointer' }}
                          >
                            100% Cobro Completo
                          </button>
                        )}
                      </div>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        disabled={!isEnabled}
                        placeholder={isEnabled ? "0.00" : "Selecciona este método para habilitar"}
                        value={paymentBreakdown.cashVes}
                        onChange={(e) => setPaymentBreakdown({ ...paymentBreakdown, cashVes: e.target.value })}
                        className="form-input"
                        style={{
                          padding: '6px 10px',
                          fontSize: '0.90rem',
                          fontWeight: 700,
                          background: isEnabled ? '#FFFFFF' : '#F3F4F6',
                          cursor: isEnabled ? 'text' : 'not-allowed'
                        }}
                      />
                    </div>
                  );
                })()}

                {/* 3. Punto de Venta */}
                {(() => {
                  const isEnabled = isMethodEnabled('posDebitVes');
                  return (
                    <div style={{
                      background: isEnabled ? '#FFFFFF' : '#F9FAFB',
                      padding: '9px 12px',
                      borderRadius: '8px',
                      border: isEnabled ? '1.5px solid var(--c-primary)' : '1px solid #E5E7EB',
                      opacity: isEnabled ? 1 : 0.60,
                      transition: 'all 0.15s ease'
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <label
                          onClick={() => {
                            if (selectedPaymentMethod === 'MIXED') handleToggleMixedMethod('posDebitVes');
                            else handleSelectSingleMethod('posDebitVes');
                          }}
                          style={{ fontSize: '0.80rem', fontWeight: 800, color: isEnabled ? 'var(--text-main)' : 'var(--text-muted)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
                        >
                          {selectedPaymentMethod === 'MIXED' && (
                            <input
                              type="checkbox"
                              checked={isEnabled}
                              onChange={() => handleToggleMixedMethod('posDebitVes')}
                              style={{ cursor: 'pointer' }}
                            />
                          )}
                          <span>💳 Punto de Venta / Tarjeta Débito (VES Bs.)</span>
                          {!isEnabled && (
                            <span style={{ fontSize: '0.64rem', color: '#9CA3AF', background: '#E5E7EB', padding: '1px 5px', borderRadius: '4px', fontWeight: 600 }}>
                              Deshabilitado
                            </span>
                          )}
                        </label>
                        {isEnabled && (
                          <button
                            type="button"
                            onClick={() => setPaymentBreakdown(prev => ({ ...prev, posDebitVes: netAmountVes.toFixed(2) }))}
                            style={{ background: 'none', border: 'none', color: 'var(--c-primary)', fontSize: '0.70rem', fontWeight: 700, cursor: 'pointer' }}
                          >
                            100% Cobro Completo
                          </button>
                        )}
                      </div>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        disabled={!isEnabled}
                        placeholder={isEnabled ? "0.00" : "Selecciona este método para habilitar"}
                        value={paymentBreakdown.posDebitVes}
                        onChange={(e) => setPaymentBreakdown({ ...paymentBreakdown, posDebitVes: e.target.value })}
                        className="form-input"
                        style={{
                          padding: '6px 10px',
                          fontSize: '0.90rem',
                          fontWeight: 700,
                          background: isEnabled ? '#FFFFFF' : '#F3F4F6',
                          cursor: isEnabled ? 'text' : 'not-allowed'
                        }}
                      />
                    </div>
                  );
                })()}

                {/* 4. Pago Móvil */}
                {(() => {
                  const isEnabled = isMethodEnabled('pagoMovilVes');
                  return (
                    <div style={{
                      background: isEnabled ? '#FFFFFF' : '#F9FAFB',
                      padding: '9px 12px',
                      borderRadius: '8px',
                      border: isEnabled ? '1.5px solid var(--c-primary)' : '1px solid #E5E7EB',
                      opacity: isEnabled ? 1 : 0.60,
                      transition: 'all 0.15s ease'
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <label
                          onClick={() => {
                            if (selectedPaymentMethod === 'MIXED') handleToggleMixedMethod('pagoMovilVes');
                            else handleSelectSingleMethod('pagoMovilVes');
                          }}
                          style={{ fontSize: '0.80rem', fontWeight: 800, color: isEnabled ? 'var(--text-main)' : 'var(--text-muted)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
                        >
                          {selectedPaymentMethod === 'MIXED' && (
                            <input
                              type="checkbox"
                              checked={isEnabled}
                              onChange={() => handleToggleMixedMethod('pagoMovilVes')}
                              style={{ cursor: 'pointer' }}
                            />
                          )}
                          <span>📱 Pago Móvil (VES Bs.)</span>
                          {!isEnabled && (
                            <span style={{ fontSize: '0.64rem', color: '#9CA3AF', background: '#E5E7EB', padding: '1px 5px', borderRadius: '4px', fontWeight: 600 }}>
                              Deshabilitado
                            </span>
                          )}
                        </label>
                        {isEnabled && (
                          <button
                            type="button"
                            onClick={() => setPaymentBreakdown(prev => ({ ...prev, pagoMovilVes: netAmountVes.toFixed(2) }))}
                            style={{ background: 'none', border: 'none', color: 'var(--c-primary)', fontSize: '0.70rem', fontWeight: 700, cursor: 'pointer' }}
                          >
                            100% Cobro Completo
                          </button>
                        )}
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '8px' }}>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          disabled={!isEnabled}
                          placeholder={isEnabled ? "Monto en Bs." : "Inactivo"}
                          value={paymentBreakdown.pagoMovilVes}
                          onChange={(e) => setPaymentBreakdown({ ...paymentBreakdown, pagoMovilVes: e.target.value })}
                          className="form-input"
                          style={{
                            padding: '6px 10px',
                            fontSize: '0.90rem',
                            fontWeight: 700,
                            background: isEnabled ? '#FFFFFF' : '#F3F4F6',
                            cursor: isEnabled ? 'text' : 'not-allowed'
                          }}
                        />
                        <input
                          type="text"
                          disabled={!isEnabled}
                          placeholder={isEnabled ? "Últimos 4 dígitos ref" : "Inactivo"}
                          value={paymentBreakdown.pagoMovilRef}
                          onChange={(e) => setPaymentBreakdown({ ...paymentBreakdown, pagoMovilRef: e.target.value })}
                          className="form-input"
                          style={{
                            padding: '6px 10px',
                            fontSize: '0.82rem',
                            background: isEnabled ? '#FFFFFF' : '#F3F4F6',
                            cursor: isEnabled ? 'text' : 'not-allowed'
                          }}
                        />
                      </div>
                    </div>
                  );
                })()}

                {/* 5. Zelle */}
                {(() => {
                  const isEnabled = isMethodEnabled('zelleUsd');
                  return (
                    <div style={{
                      background: isEnabled ? '#FFFFFF' : '#F9FAFB',
                      padding: '9px 12px',
                      borderRadius: '8px',
                      border: isEnabled ? '1.5px solid var(--c-primary)' : '1px solid #E5E7EB',
                      opacity: isEnabled ? 1 : 0.60,
                      transition: 'all 0.15s ease'
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <label
                          onClick={() => {
                            if (selectedPaymentMethod === 'MIXED') handleToggleMixedMethod('zelleUsd');
                            else handleSelectSingleMethod('zelleUsd');
                          }}
                          style={{ fontSize: '0.80rem', fontWeight: 800, color: isEnabled ? 'var(--text-main)' : 'var(--text-muted)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
                        >
                          {selectedPaymentMethod === 'MIXED' && (
                            <input
                              type="checkbox"
                              checked={isEnabled}
                              onChange={() => handleToggleMixedMethod('zelleUsd')}
                              style={{ cursor: 'pointer' }}
                            />
                          )}
                          <span>🌐 Zelle / Divisa Digital (USD $)</span>
                          {!isEnabled && (
                            <span style={{ fontSize: '0.64rem', color: '#9CA3AF', background: '#E5E7EB', padding: '1px 5px', borderRadius: '4px', fontWeight: 600 }}>
                              Deshabilitado
                            </span>
                          )}
                        </label>
                        {isEnabled && (
                          <button
                            type="button"
                            onClick={() => setPaymentBreakdown(prev => ({ ...prev, zelleUsd: netAmountUsd.toFixed(2) }))}
                            style={{ background: 'none', border: 'none', color: 'var(--c-primary)', fontSize: '0.70rem', fontWeight: 700, cursor: 'pointer' }}
                          >
                            100% Cobro Completo
                          </button>
                        )}
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '8px' }}>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          disabled={!isEnabled}
                          placeholder={isEnabled ? "Monto en USD $" : "Inactivo"}
                          value={paymentBreakdown.zelleUsd}
                          onChange={(e) => setPaymentBreakdown({ ...paymentBreakdown, zelleUsd: e.target.value })}
                          className="form-input"
                          style={{
                            padding: '6px 10px',
                            fontSize: '0.90rem',
                            fontWeight: 700,
                            background: isEnabled ? '#FFFFFF' : '#F3F4F6',
                            cursor: isEnabled ? 'text' : 'not-allowed'
                          }}
                        />
                        <input
                          type="text"
                          disabled={!isEnabled}
                          placeholder={isEnabled ? "Ref / Titular Zelle" : "Inactivo"}
                          value={paymentBreakdown.zelleRef}
                          onChange={(e) => setPaymentBreakdown({ ...paymentBreakdown, zelleRef: e.target.value })}
                          className="form-input"
                          style={{
                            padding: '6px 10px',
                            fontSize: '0.82rem',
                            background: isEnabled ? '#FFFFFF' : '#F3F4F6',
                            cursor: isEnabled ? 'text' : 'not-allowed'
                          }}
                        />
                      </div>
                    </div>
                  );
                })()}

              </div>

              {/* Dynamic Status / Change / Remaining Bar */}
              <div style={{
                background: remainingDueUsd > 0.01 ? '#FFFDF5' : '#F0FDF4',
                border: `1.5px solid ${remainingDueUsd > 0.01 ? '#FDE68A' : '#BBF7D0'}`,
                borderRadius: 'var(--radius-sm)',
                padding: '12px 14px',
                marginBottom: '16px'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                  <span style={{ fontSize: '0.80rem', color: 'var(--text-muted)', fontWeight: 700 }}>Total Abonado:</span>
                  <strong style={{ fontSize: '0.96rem', color: 'var(--text-main)' }}>
                    US${totalPaidConvertedUsd.toFixed(2)} ({(totalPaidConvertedUsd * config.vesExchangeRate).toFixed(2)} VES)
                  </strong>
                </div>

                {remainingDueUsd > 0.01 ? (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: '#B45309', fontWeight: 800, fontSize: '0.88rem' }}>
                    <span>Faltante por Cubrir:</span>
                    <span>US${remainingDueUsd.toFixed(2)} ({remainingDueVes.toFixed(2)} VES)</span>
                  </div>
                ) : changeDueUsd > 0.01 ? (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: '#15803D', fontWeight: 800, fontSize: '0.88rem' }}>
                    <span>Vuelto / Cambio a Entregar:</span>
                    <span>US${changeDueUsd.toFixed(2)} ({changeDueVes.toFixed(2)} VES)</span>
                  </div>
                ) : (
                  <div style={{ color: '#15803D', fontWeight: 800, fontSize: '0.84rem', textAlign: 'center' }}>
                    ✓ Monto de la factura cubierto con exactitud
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => setShowSplitPaymentModal(false)}
                  className="btn btn-secondary"
                  style={{ flex: 1 }}
                >
                  Volver
                </button>
                <button
                  type="button"
                  disabled={remainingDueUsd > 0.01}
                  onClick={() => handleRegisterPurchase()}
                  className="btn btn-accent"
                  style={{ flex: 1.5, fontWeight: 800 }}
                >
                  ✓ Confirmar Cobro & Emitir Factura
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL: CREAR / EDITAR PRODUCTO EN CATÁLOGO */}
      {showProductModal && (
        <div className="modal-overlay" onClick={() => setShowProductModal(false)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '480px', padding: '24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 style={{ fontSize: '1.18rem', fontWeight: 800, margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Package size={20} color="var(--c-primary)" />
                {editingProduct ? 'Editar Producto / Servicio' : 'Nuevo Producto o Servicio'}
              </h3>
              <button onClick={() => setShowProductModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSaveProduct}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.5fr', gap: '10px', marginBottom: '12px' }}>
                <div className="form-group">
                  <label className="form-label">Código SKU / Barra</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Ej. SKU-01"
                    value={productForm.code}
                    onChange={(e) => setProductForm({ ...productForm, code: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Categoría *</label>
                  <select
                    className="form-input"
                    value={productForm.category}
                    onChange={(e) => setProductForm({ ...productForm, category: e.target.value })}
                  >
                    <option value="Servicio">Servicio</option>
                    <option value="Producto">Producto Físico</option>
                    <option value="Tratamiento">Tratamiento</option>
                    <option value="Alimentos">Alimentos / Bebidas</option>
                    <option value="General">General</option>
                  </select>
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">Nombre del Producto / Servicio *</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Ej. Corte Clásico / Lavado & Peinado"
                  value={productForm.name}
                  onChange={(e) => setProductForm({ ...productForm, name: e.target.value })}
                  required
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '12px' }}>
                <div className="form-group">
                  <label className="form-label">Precio PVP (USD $ - IVA incluido) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.1"
                    className="form-input"
                    placeholder="Ej. 1.00"
                    value={productForm.priceUsd}
                    onChange={(e) => setProductForm({ ...productForm, priceUsd: e.target.value })}
                    required
                  />
                  {productForm.priceUsd > 0 && (
                    <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                      ≈ Bs. {(parseFloat(productForm.priceUsd) * (config.vesExchangeRate || 1)).toFixed(2)} (IVA ya incluido)
                    </div>
                  )}
                </div>

                <div className="form-group">
                  <label className="form-label">Tratamiento Fiscal *</label>
                  <select
                    className="form-input"
                    value={productForm.taxType}
                    onChange={(e) => setProductForm({ ...productForm, taxType: e.target.value })}
                  >
                    <option value="GRAVABLE_16">Gravable (16% IVA)</option>
                    <option value="EXENTO_0">Exento (0% IVA)</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px', background: '#F8FAFC', padding: '10px 12px', borderRadius: '8px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.80rem', fontWeight: 700, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={productForm.isService}
                    onChange={(e) => setProductForm({ ...productForm, isService: e.target.checked })}
                  />
                  <span>Es un Servicio (Sin control estricto de existencias)</span>
                </label>
              </div>

              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => setShowProductModal(false)}
                  className="btn btn-secondary"
                  style={{ flex: 1 }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-accent"
                  style={{ flex: 1.2, fontWeight: 800 }}
                >
                  {editingProduct ? 'Actualizar Producto' : 'Guardar en Catálogo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: PROPUESTA DE RECOMPENSA DE TIENDA */}
      {showProposeRewardModal && (
        <div className="modal-overlay" onClick={() => setShowProposeRewardModal(false)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ padding: '24px', maxWidth: '520px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <div>
                <h3 style={{ fontSize: '1.18rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px', margin: 0 }}>
                  <Gift size={20} color="var(--c-primary)" />
                  Proponer Beneficio Exclusivo
                </h3>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                  Para el local: <strong>{safeStore.name}</strong>
                </div>
              </div>
              <button
                onClick={() => setShowProposeRewardModal(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{
              background: '#F8FAFC',
              border: '1px solid #EDE2D5',
              borderRadius: '10px',
              padding: '10px 14px',
              marginBottom: '16px',
              fontSize: '0.78rem',
              color: 'var(--text-muted)',
              lineHeight: 1.4
            }}>
              <strong style={{ color: 'var(--c-primary)' }}>Flujo de Aprobación:</strong> La recompensa quedará registrada en estado <strong>PENDIENTE</strong> y el Administrador del sistema la aprobará para que aparezca en el catálogo público de tus clientes.
            </div>

            <form onSubmit={handleSubmitRewardProposal}>
              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label" style={{ fontWeight: 700, fontSize: '0.82rem' }}>Nombre de la Recompensa *</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Ej. Café Americano + Croissant de Cortesía"
                  value={rewardProposalForm.title}
                  onChange={(e) => setRewardProposalForm({ ...rewardProposalForm, title: e.target.value })}
                  required
                />
              </div>

              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label" style={{ fontWeight: 700, fontSize: '0.82rem' }}>Descripción y Condiciones *</label>
                <textarea
                  className="form-textarea"
                  rows="2"
                  placeholder="Ej. Válido de Lunes a Viernes en nuestro mostrador para compras superiores a US$5.00."
                  value={rewardProposalForm.description}
                  onChange={(e) => setRewardProposalForm({ ...rewardProposalForm, description: e.target.value })}
                  required
                />
              </div>

              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label" style={{ fontWeight: 700, fontSize: '0.82rem' }}>Categoría de Beneficio *</label>
                <select
                  className="form-input"
                  value={rewardProposalForm.category}
                  onChange={(e) => setRewardProposalForm({ ...rewardProposalForm, category: e.target.value })}
                >
                  <option value="Cortesía">Cortesía de la Casa</option>
                  <option value="Producto Gratis">Producto Gratis</option>
                  <option value="Descuento Especial">Descuento Especial en Compra</option>
                  <option value="Gift Card">Gift Card del Local</option>
                  <option value="Saldo en Compra">Saldo a Favor en Caja</option>
                </select>
              </div>

              {/* META DE SELLOS (Cartilla Digital de Fidelización) */}
              <div style={{
                background: 'linear-gradient(135deg, #FFFDF8 0%, #FEF3C7 100%)',
                border: '1.5px solid #FCD34D',
                borderRadius: '12px',
                padding: '14px',
                marginBottom: '14px'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <label className="form-label" style={{ fontWeight: 800, fontSize: '0.84rem', color: '#92400E', margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontSize: '1.05rem' }}>🎯</span>
                    <span>Sellos Necesarios para Canjear este Premio *</span>
                  </label>
                  <span style={{
                    background: '#B45309',
                    color: '#FFFFFF',
                    fontWeight: 900,
                    fontSize: '0.78rem',
                    padding: '2px 9px',
                    borderRadius: '8px'
                  }}>
                    {rewardProposalForm.stampsCost || 6} sellos
                  </span>
                </div>

                <p style={{ fontSize: '0.74rem', color: '#78350F', margin: '0 0 10px 0', lineHeight: 1.35 }}>
                  Define cuántos sellos de su cartilla debe acumular el cliente en la app móvil o mostrador para canjear este premio.
                </p>

                {/* Quick chip presets */}
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '10px' }}>
                  {[3, 4, 6, 8, 10, 12].map(stCount => (
                    <button
                      key={stCount}
                      type="button"
                      onClick={() => setRewardProposalForm({ ...rewardProposalForm, stampsCost: stCount })}
                      style={{
                        padding: '5px 12px',
                        borderRadius: '8px',
                        border: ((rewardProposalForm.stampsCost || 6) === stCount) ? '2px solid #B45309' : '1px solid #FDE68A',
                        background: ((rewardProposalForm.stampsCost || 6) === stCount) ? '#92400E' : '#FFFFFF',
                        color: ((rewardProposalForm.stampsCost || 6) === stCount) ? '#FFFFFF' : '#92400E',
                        fontWeight: 800,
                        fontSize: '0.78rem',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      {stCount} sellos
                    </button>
                  ))}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    className="form-input"
                    value={rewardProposalForm.stampsCost || 6}
                    onChange={(e) => setRewardProposalForm({ ...rewardProposalForm, stampsCost: parseInt(e.target.value, 10) || 1 })}
                    style={{ maxWidth: '140px', fontWeight: 800, fontSize: '0.88rem' }}
                    required
                  />
                  <span style={{ fontSize: '0.75rem', color: '#92400E', fontWeight: 600 }}>
                    sellos requeridos en la cartilla
                  </span>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '12px' }}>
                <div className="form-group">
                  <label className="form-label" style={{ fontWeight: 700, fontSize: '0.82rem' }}>
                    Costo en Puntos * (Mín. {config.minRedemptionPoints || 100})
                  </label>
                  <input
                    type="number"
                    min={config.minRedemptionPoints || 100}
                    step="5"
                    className="form-input"
                    value={rewardProposalForm.pointsCost}
                    onChange={(e) => {
                      const pts = parseInt(e.target.value, 10) || 0;
                      const calculatedUsd = (pts * (config.pointValueUsd || 0.05)).toFixed(2);
                      setRewardProposalForm({
                        ...rewardProposalForm,
                        pointsCost: e.target.value,
                        nominalValueUsd: calculatedUsd
                      });
                    }}
                    required
                  />
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                    Regla RN-08: Mín. {config.minRedemptionPoints || 100} pts
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label" style={{ fontWeight: 700, fontSize: '0.82rem' }}>Valor Equivalente US$ *</label>
                  <input
                    type="number"
                    step="0.10"
                    min="1"
                    className="form-input"
                    value={rewardProposalForm.nominalValueUsd}
                    onChange={(e) => setRewardProposalForm({ ...rewardProposalForm, nominalValueUsd: e.target.value })}
                    required
                  />
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                    Sugerido: 100 pts = US$5.00
                  </div>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '16px' }}>
                <div className="form-group">
                  <label className="form-label" style={{ fontWeight: 700, fontSize: '0.82rem' }}>Stock Disponible</label>
                  <input
                    type="number"
                    min="1"
                    className="form-input"
                    value={rewardProposalForm.availableStock}
                    onChange={(e) => setRewardProposalForm({ ...rewardProposalForm, availableStock: e.target.value })}
                    required
                  />
                </div>

                <div className="form-group">
                  <label className="form-label" style={{ fontWeight: 700, fontSize: '0.82rem' }}>Vigencia (Días)</label>
                  <input
                    type="number"
                    min="1"
                    className="form-input"
                    value={rewardProposalForm.validityDays}
                    onChange={(e) => setRewardProposalForm({ ...rewardProposalForm, validityDays: e.target.value })}
                    required
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => setShowProposeRewardModal(false)}
                  className="btn btn-secondary"
                  style={{ flex: 1, padding: '10px' }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ flex: 1.5, padding: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                >
                  <Send size={15} />
                  <span>Enviar Propuesta a Administración</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: REGISTRO CLIENTE RÁPIDO */}
      {showNewClientModal && (
        <div className="modal-overlay" onClick={() => setShowNewClientModal(false)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ padding: '22px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 style={{ fontSize: '1.15rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '6px' }}>
                <UserPlus size={18} color="var(--c-primary)" />
                Registro Rápido de Cliente
              </h3>
              <button onClick={() => setShowNewClientModal(false)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateClient}>
              <div className="form-group">
                <label className="form-label">Nombre Completo *</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Ej. Andrés Zambrano"
                  value={newClientForm.name}
                  onChange={(e) => setNewClientForm({ ...newClientForm, name: e.target.value })}
                  required
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div className="form-group">
                  <label className="form-label">Teléfono *</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Ej. +58 414 1112233"
                    value={newClientForm.phone}
                    onChange={(e) => setNewClientForm({ ...newClientForm, phone: e.target.value })}
                    required
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Cédula / ID *</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Ej. V-20123456"
                    value={newClientForm.docId}
                    onChange={(e) => setNewClientForm({ ...newClientForm, docId: e.target.value })}
                    required
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">Correo (Opcional)</label>
                <input
                  type="email"
                  className="form-input"
                  placeholder="cliente@email.com"
                  value={newClientForm.email}
                  onChange={(e) => setNewClientForm({ ...newClientForm, email: e.target.value })}
                />
              </div>

              <div style={{ display: 'flex', gap: '8px', marginTop: '16px' }}>
                <button
                  type="button"
                  onClick={() => setShowNewClientModal(false)}
                  className="btn btn-secondary"
                  style={{ flex: 1 }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-accent"
                  style={{ flex: 1 }}
                >
                  Registrar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: DEVOLUCIÓN */}
      {returnModalPurchase && (
        <div className="modal-overlay" onClick={() => setReturnModalPurchase(null)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ padding: '22px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--c-rose)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <RotateCcw size={18} />
                Devolución & Reversión (RN-07)
              </h3>
              <button onClick={() => setReturnModalPurchase(null)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>

            <div style={{ background: '#F4FBF7', padding: '12px', borderRadius: 'var(--radius-md)', fontSize: '0.82rem', marginBottom: '14px' }}>
              <div>Factura: <strong>{returnModalPurchase.reference}</strong></div>
              <div>Cliente: <strong>{returnModalPurchase.clientName}</strong></div>
              <div>Monto Original: <strong>US${returnModalPurchase.amountUsd.toFixed(2)}</strong></div>
              <div>Puntos Otorgados: <strong>{returnModalPurchase.pointsEarned} pts</strong></div>
            </div>

            <form onSubmit={handleProcessReturn}>
              <div className="form-group">
                <label className="form-label">Tipo de Devolución</label>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setReturnType('TOTAL');
                      setReturnAmount(returnModalPurchase.amountUsd.toString());
                    }}
                    className="btn"
                    style={{
                      flex: 1,
                      background: returnType === 'TOTAL' ? 'var(--c-primary)' : '#FFFFFF',
                      color: returnType === 'TOTAL' ? '#fff' : 'var(--text-main)',
                      border: '1px solid var(--border-subtle)'
                    }}
                  >
                    Total (100%)
                    Total (100%)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReturnType('PARTIAL');
                      setReturnAmount((returnModalPurchase.amountUsd / 2).toFixed(2));
                    }}
                    className="btn"
                    style={{
                      flex: 1,
                      background: returnType === 'PARTIAL' ? 'var(--c-primary)' : '#FFFFFF',
                      color: returnType === 'PARTIAL' ? '#fff' : 'var(--text-main)',
                      border: '1px solid var(--border-subtle)'
                    }}
                  >
                    Parcial
                  </button>
                </div>
              </div>

              {returnType === 'PARTIAL' && (
                <div className="form-group">
                  <label className="form-label">Monto Devuelto (USD)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    max={returnModalPurchase.amountUsd}
                    className="form-input"
                    value={returnAmount}
                    onChange={(e) => setReturnAmount(e.target.value)}
                    required
                  />
                </div>
              )}

              <div className="form-group">
                <label className="form-label">Motivo (RN-12 Auditoría) *</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Ej. Talla incorrecta o devolución de mercancía"
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  required
                />
              </div>

              <div style={{ display: 'flex', gap: '8px', marginTop: '16px' }}>
                <button
                  type="button"
                  onClick={() => setReturnModalPurchase(null)}
                  className="btn btn-secondary"
                  style={{ flex: 1 }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-danger"
                  style={{ flex: 1 }}
                >
                  Revertir Puntos
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* MODAL: AUDITORÍA DE HISTORIAL Y APROBACIÓN DE CANJE EN CAJA */}
      {selectedPendingRedemption && (() => {
        const req = selectedPendingRedemption;
        const targetClient = clients.find(c => c.id === req.clientId);
        const clientStorePts = Math.max(
          (targetClient?.storeBalances && targetClient.storeBalances[selectedStore.id]) || 0,
          (targetClient?.storeBalances && targetClient.storeBalances['ALL']) || 0,
          targetClient?.pointsBalance || 0,
          req.pointsCost || 0
        );
        const hasSufficientPts = clientStorePts >= req.pointsCost;

        // Filter purchases made by this client in this branch specifically
        const clientPurchasesInStore = purchases.filter(
          p => p.clientId === req.clientId && p.storeId === selectedStore.id && p.status === 'VALIDADA'
        );
        const totalSpentInStore = clientPurchasesInStore.reduce((sum, p) => sum + p.amountUsd, 0);
        const totalEarnedInStore = clientPurchasesInStore.reduce((sum, p) => sum + p.pointsEarned, 0);

        return (
          <div className="modal-overlay" onClick={() => setSelectedPendingRedemption(null)}>
            <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '640px', width: '100%', padding: 'clamp(16px, 3vw, 24px)', boxSizing: 'border-box', overflowX: 'hidden' }}>

              {/* Modal Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '12px', marginBottom: '16px' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <ShieldCheck size={20} color="var(--c-primary)" />
                    <h3 style={{ fontSize: '1.2rem', fontWeight: 800 }}>Validar y Aprobar Saldo de Puntos para Compra</h3>
                  </div>
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                    {selectedStore.name} • Solicitud ID: #{req.id} • Ref: {req.voucherCode}
                  </p>
                </div>
                <button
                  onClick={() => setSelectedPendingRedemption(null)}
                  style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
                >
                  <X size={20} />
                </button>
              </div>

              {/* Client & Requested Reward Header Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', marginBottom: '16px' }}>
                <div style={{ background: '#F8FAFC', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>
                    Cliente Solicitante
                  </div>
                  <div style={{ fontWeight: 800, fontSize: '0.98rem', color: 'var(--text-main)', marginTop: '2px' }}>
                    {req.clientName}
                  </div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                    Cédula: {req.clientDocId} • Tel: {req.clientPhone}
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#15803D', fontWeight: 700, marginTop: '3px' }}>
                    ✓ Presencia en mostrador: QR verificado
                  </div>
                </div>

                <div style={{ background: '#F8FAFC', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>
                    Saldo a Sumar a la Compra
                  </div>
                  <div style={{ fontWeight: 800, fontSize: '1.1rem', color: '#15803D', marginTop: '2px' }}>
                    +US${req.nominalValueUsd?.toFixed(2)}
                  </div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--c-primary)', fontWeight: 700 }}>
                    Canje de cupón o recompensa
                  </div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)', marginTop: '3px' }}>
                    Saldo actual en tienda: <strong>US${(clientStorePts * config.pointValueUsd).toFixed(2)}</strong>
                  </div>
                </div>
              </div>

              {/* Point Legitimacy Verification Banner */}
              {hasSufficientPts ? (
                <div style={{
                  background: '#ECFDF5',
                  border: '1.5px solid #10B981',
                  borderRadius: 'var(--radius-md)',
                  padding: '12px 14px',
                  marginBottom: '16px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px'
                }}>
                  <CheckCircle2 size={22} color="#059669" style={{ flexShrink: 0 }} />
                  <div style={{ fontSize: '0.82rem', color: '#065F46', lineHeight: 1.4 }}>
                    <strong>✓ Verificación Conforme:</strong> El cliente tiene saldo de recompensas disponible en <strong>{selectedStore.name}</strong> para aplicar a esta compra.
                  </div>
                </div>
              ) : (
                <div style={{
                  background: '#FFF1F2',
                  border: '1.5px solid #F43F5E',
                  borderRadius: 'var(--radius-md)',
                  padding: '12px 14px',
                  marginBottom: '16px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px'
                }}>
                  <AlertCircle size={22} color="#E11D48" style={{ flexShrink: 0 }} />
                  <div style={{ fontSize: '0.82rem', color: '#9F1239', lineHeight: 1.4 }}>
                    <strong>⚠ Saldo Insuficiente en esta Sucursal:</strong> El cliente tiene {clientStorePts} pts en {selectedStore.name} y el canje requiere {req.pointsCost} pts.
                  </div>
                </div>
              )}

              {/* Client Purchases History in this Branch */}
              <div style={{ marginBottom: '18px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <div style={{ fontSize: '0.86rem', fontWeight: 800, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Receipt size={16} color="var(--c-primary)" />
                    <span>Compras mayores a $25 en {selectedStore.name} ({clientPurchasesInStore.length})</span>
                  </div>
                  <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                    Total Facturado: <strong>US${totalSpentInStore.toFixed(2)}</strong> (+{totalEarnedInStore} pts)
                  </span>
                </div>

                {clientPurchasesInStore.length > 0 ? (
                  <div className="custom-table-container" style={{ maxHeight: '170px', overflowY: 'auto', border: '1px solid var(--border-subtle)', borderRadius: 'var(--radius-sm)' }}>
                    <table className="custom-table" style={{ fontSize: '0.78rem' }}>
                      <thead>
                        <tr>
                          <th>Fecha</th>
                          <th>Factura / Ref</th>
                          <th>Monto USD</th>
                          <th>Puntos Obtenidos</th>
                          <th>Cajero</th>
                          <th>Estado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {clientPurchasesInStore.map(p => (
                          <tr key={p.id}>
                            <td>{p.date}</td>
                            <td><strong>{p.reference}</strong></td>
                            <td>US${p.amountUsd.toFixed(2)}</td>
                            <td>
                              <span className="badge badge-accent">+{p.pointsEarned} pts</span>
                            </td>
                            <td>{p.cashier || 'Cajero'}</td>
                            <td>
                              <span className="badge badge-emerald">{p.status}</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div style={{ padding: '16px', textAlign: 'center', background: '#F9FAFB', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-subtle)', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                    No se registran compras previas registradas para este cliente en esta sucursal específica.
                  </div>
                )}
              </div>

              {/* Point Balance Impact */}
              <div style={{
                background: '#FDF2F4',
                border: '1.5px solid var(--c-primary)',
                borderRadius: 'var(--radius-md)',
                padding: '12px 16px',
                marginBottom: '18px',
                fontSize: '0.84rem'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Saldo actual en {selectedStore.name.replace('Sucursal ', '')}:</span>
                  <strong>US${(clientStorePts * config.pointValueUsd).toFixed(2)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px', color: 'var(--c-rose)' }}>
                  <span>Descuento a aplicar a la compra:</span>
                  <strong>-US${req.nominalValueUsd?.toFixed(2)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--border-subtle)', paddingTop: '6px' }}>
                  <span style={{ fontWeight: 800, color: 'var(--c-primary)' }}>Nuevo saldo en este local:</span>
                  <strong style={{ fontSize: `0.96rem`, color: `var(--c-primary)` }}>
                    US${(Math.max(0, clientStorePts - req.pointsCost) * config.pointValueUsd).toFixed(2)}
                  </strong>
                </div>
              </div>
              {
                showRejectForm ? (
                  <div
                    style={{ background: `#FFF1F2`, border: `1px solid #FECDD3`, padding: `14px`, borderRadius: `var(--radius-md)`, marginBottom: `14px` }}
                  >
                    <label className="form-label" style={{ color: `#9F1239`, fontWeight: 800 }}>Motivo del Rechazo de Canje</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="Ej. Saldo insuficiente o inconsistencia en facturas"
                      value={rejectionReasonInput}
                      onChange={e => setRejectionReasonInput(e.target.value)}
                      style={{ marginBottom: `10px` }}
                    />
                    <div style={{ display: `flex`, gap: `8px` }}>
                      <button
                        type="button"
                        onClick={() => setShowRejectForm(false)}
                        className="btn btn-secondary"
                        style={{ flex: 1 }}
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRejectPendingRedemption(req)}
                        className="btn btn-danger"
                        style={{ flex: 1 }}
                      >
                        Confirmar Rechazo
                      </button>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: `flex`, gap: `10px`, flexWrap: `wrap`, width: `100%`, boxSizing: `border-box` }}>
                    <button
                      type="button"
                      onClick={() => setShowRejectForm(true)}
                      className="btn btn-danger"
                      style={{ flex: `1 1 140px`, padding: `12px`, boxSizing: `border-box`, whiteSpace: `normal`, textAlign: `center` }}
                    >
                      Rechazar Solicitud
                    </button>
                    <button
                      type="button"
                      disabled={!hasSufficientPts}
                      onClick={() => handleApprovePendingRedemption(req)}
                      className="btn btn-accent"
                      style={{ flex: `2 1 220px`, padding: `12px`, fontSize: `0.94rem`, fontWeight: 800, display: `flex`, alignItems: `center`, justifyContent: `center`, gap: `8px`, boxSizing: `border-box`, whiteSpace: `normal`, textAlign: `center` }}
                    >
                      <CheckCircle2 size={18} />
                      <span>✓ Aprobar y Sumar Saldo (+US${req.nominalValueUsd?.toFixed(2)})</span>
                    </button>
                  </div>
                )
              }
            </div>
          </div>
        );
      })()}
      {
        showClientStampsHistoryModal && identifiedClient && (
          <div className="modal-overlay" onClick={() => setShowClientStampsHistoryModal(false)}>
            <div
              className="modal-dialog"
              onClick={e => e.stopPropagation()}
              style={{ maxWidth: `640px`, width: `92%`, maxHeight: `88vh`, display: `flex`, flexDirection: `column`, padding: `0`, overflow: `hidden` }}
            >
              <div
                style={{ padding: `18px 22px`, borderBottom: `1px solid var(--border-subtle)`, background: `#FFFFFF`, display: `flex`, alignItems: `center`, justifyContent: `space-between` }}
              >
                <div style={{ display: `flex`, alignItems: `center`, gap: `10px` }}>
                  <div
                    style={{ width: `38px`, height: `38px`, borderRadius: `10px`, background: `#F6F3FF`, color: `var(--c-primary)`, display: `flex`, alignItems: `center`, justifyContent: `center` }}
                  >
                    <History size={20} />
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: `1.15rem`, fontWeight: 800 }}>Historial de Sellos del Cliente</h3>
                    <div style={{ fontSize: `0.78rem`, color: `var(--text-muted)` }}>
                      Auditoría de sellos y canjes aprobados en
                      <strong>{safeStore.name}</strong>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowClientStampsHistoryModal(false)}
                  style={{ background: `none`, border: `none`, color: `var(--text-muted)`, cursor: `pointer`, padding: `4px` }}
                >
                  <X size={20} />
                </button>
              </div>
              <div
                style={{ padding: `14px 22px`, background: `#FFFDF5`, borderBottom: `1px solid #FDE68A`, display: `flex`, alignItems: `center`, justifyContent: `space-between`, flexWrap: `wrap`, gap: `12px` }}
              >
                <div>
                  <div style={{ display: `flex`, alignItems: `center`, gap: `8px` }}>
                    <strong style={{ fontSize: `1.02rem`, color: `var(--text-main)` }}>{identifiedClient.name}</strong>
                    <span className="badge badge-primary">{identifiedClient.tier || `Cliente`}</span>
                  </div>
                  <div style={{ fontSize: `0.76rem`, color: `var(--text-muted)`, marginTop: `2px` }}>
                    Cédula:
                    <strong>{identifiedClient.docId || identifiedClient.cedula || `N/A`}</strong>
                    • Tlf:
                    {identifiedClient.phone || `N/A`}
                  </div>
                </div>
                {
                  (() => {
                    let e = (identifiedClient.loyaltyCards || []).find(e => isMatchStore(e.storeId, safeStore.id, e.storeName, safeStore.name)), t = e ? Number(e.currentStamps || 0) : 0, n = Number(e ? e.stampsTarget || safeStore.stampsTarget || 6 : safeStore.stampsTarget || 6);
                    return (
                      <div
                        style={{ background: `#FFFFFF`, border: `1.5px solid #F59E0B`, borderRadius: `8px`, padding: `6px 12px`, textAlign: `right` }}
                      >
                        <div style={{ fontSize: `0.68rem`, color: `#92400E`, fontWeight: 700, textTransform: `uppercase` }}>Saldo en Tarjeta Activa</div>
                        <div style={{ fontSize: `1.1rem`, fontWeight: 900, color: `#B45309` }}>{t} de {n} sellos</div>
                      </div>
                    );
                  })()
                }
              </div>
              <div style={{ padding: `18px 22px`, overflowY: `auto`, flex: 1, maxHeight: `55vh` }}>
                {
                  clientStoreStampHistory.length === 0 ? (
                    <div
                      style={{ padding: `36px 20px`, textAlign: `center`, background: `#F9FAFB`, borderRadius: `var(--radius-sm)`, border: `1px dashed var(--border-subtle)` }}
                    >
                      <div
                        style={{ width: `48px`, height: `48px`, borderRadius: `50%`, background: `#EEF2FF`, color: `#4F46E5`, display: `flex`, alignItems: `center`, justifyContent: `center`, margin: `0 auto 12px` }}
                      >
                        <ShieldCheck size={24} />
                      </div>
                      <h4 style={{ fontSize: `0.98rem`, fontWeight: 700, marginBottom: `6px`, color: `var(--text-main)` }}>
                        Sin sellos registrados aún en este local
                      </h4>
                      <p
                        style={{ fontSize: `0.82rem`, color: `var(--text-muted)`, maxWidth: `420px`, margin: `0 auto`, lineHeight: 1.5 }}
                      >
                        Cada vez que el cliente escanee su código QR en mostrador o registre una compra elegible, los sellos aprobados quedarán auditados aquí con fecha, hora y cajero responsable para seguridad y transparencia mutua.
                      </p>
                    </div>
                  ) : (
                    <div style={{ display: `flex`, flexDirection: `column`, gap: `10px` }}>
                      <div
                        style={{ fontSize: `0.78rem`, color: `var(--text-muted)`, marginBottom: `4px`, fontWeight: 700, textTransform: `uppercase`, letterSpacing: `0.04em` }}
                      >
                        {clientStoreStampHistory.length}

                        {clientStoreStampHistory.length === 1 ? `registro de auditoría` : `registros de auditoría`}
                      </div>
                      {
                        clientStoreStampHistory.map(
                          (e, t) => {
                            let n = e.type === `CANJE_PREMIO`;
                            return (
                              <div
                                key={e.id || t}
                                style={{ background: n ? `#FFFBEB` : `#FFFFFF`, border: n ? `1.5px solid #FDE68A` : `1px solid var(--border-subtle)`, borderRadius: `10px`, padding: `12px 16px`, display: `flex`, alignItems: `center`, justifyContent: `space-between`, gap: `12px`, boxShadow: `0 1px 3px rgba(0,0,0,0.02)` }}
                              >
                                <div style={{ display: `flex`, alignItems: `center`, gap: `12px` }}>
                                  <div
                                    style={{ width: `38px`, height: `38px`, borderRadius: `10px`, background: n ? `#FEF3C7` : `#DCFCE7`, color: n ? `#B45309` : `#166534`, display: `flex`, alignItems: `center`, justifyContent: `center`, fontSize: `1.15rem`, flexShrink: 0 }}
                                  >
                                    {n ? `🎁` : `⭐`}
                                  </div>
                                  <div>
                                    <div style={{ display: `flex`, alignItems: `center`, gap: `8px`, flexWrap: `wrap` }}>
                                      <strong style={{ fontSize: `0.9rem`, color: `var(--text-main)` }}>{e.title}</strong>
                                      <span
                                        style={{ fontSize: `0.68rem`, fontWeight: 800, padding: `2px 8px`, borderRadius: `12px`, background: `#DCFCE7`, color: `#166534` }}
                                      >
                                        ✓ Aprobado
                                      </span>
                                    </div>
                                    <div
                                      style={{ fontSize: `0.76rem`, color: `var(--text-muted)`, marginTop: `3px`, display: `flex`, gap: `10px`, flexWrap: `wrap` }}
                                    >
                                      <span>📅 {e.date}</span>
                                      <span>
                                        👤 Por:
                                        <strong>{e.authorizedBy}</strong>
                                      </span>
                                      {
                                        e.reference && (
                                          <span>
                                            Ref:
                                            <code>{e.reference}</code>
                                          </span>
                                        )
                                      }
                                    </div>
                                    {
                                      e.notes && (
                                        <div style={{ fontSize: `0.72rem`, color: `var(--text-dim)`, fontStyle: `italic`, marginTop: `2px` }}>{e.notes}</div>
                                      )
                                    }
                                  </div>
                                </div>
                                <div style={{ textAlign: `right`, flexShrink: 0 }}>
                                  <div style={{ fontSize: `1.05rem`, fontWeight: 900, color: n ? `#D97706` : `#166534` }}>
                                    {n ? `${e.stampsDelta} sellos` : `+1 sello`}
                                  </div>
                                  {
                                    e.stampsAfter !== null && e.stampsAfter !== undefined && (
                                      <div style={{ fontSize: `0.70rem`, color: `var(--text-muted)`, fontWeight: 600 }}>Total tras acción: {e.stampsAfter}</div>
                                    )
                                  }
                                </div>
                              </div>
                            );
                          }
                        )
                      }
                    </div>
                  )
                }
              </div>
              <div
                style={{ padding: `14px 22px`, borderTop: `1px solid var(--border-subtle)`, background: `#F9FAFB`, display: `flex`, justifyContent: `flex-end` }}
              >
                <button
                  type="button"
                  onClick={() => setShowClientStampsHistoryModal(false)}
                  className="btn btn-primary"
                  style={{ padding: `8px 20px`, fontSize: `0.86rem` }}
                >
                  Cerrar Historial
                </button>
              </div>
            </div>
          </div>
        )
      }
      {
        showStoreQrModal && (
          <div className="modal-overlay" onClick={() => setShowStoreQrModal(false)}>
            <div
              className="modal-dialog"
              onClick={e => e.stopPropagation()}
              style={{ maxWidth: `420px`, padding: `24px`, textAlign: `center` }}
            >
              <div style={{ display: `flex`, justifyContent: `space-between`, alignItems: `center`, marginBottom: `14px` }}>
                <div style={{ display: `flex`, alignItems: `center`, gap: `6px` }}>
                  <Store size={18} color="var(--c-primary)" />
                  <h3 style={{ fontSize: `1.15rem`, fontWeight: 800 }}>QR de Mostrador para Canje de Saldo</h3>
                </div>
                <button
                  onClick={() => setShowStoreQrModal(false)}
                  style={{ background: `none`, border: `none`, color: `var(--text-muted)`, cursor: `pointer` }}
                >
                  <X size={18} />
                </button>
              </div>
              <div style={{ marginBottom: `14px` }}>
                <strong style={{ fontSize: `1.05rem`, color: `var(--c-primary)` }}>{safeStore.name}</strong>
                <div style={{ fontSize: `0.78rem`, color: `var(--text-muted)` }}>
                  {safeStore.address || `Caracas, Venezuela`}
                  • ID:
                  <code>{safeStore.id}</code>
                </div>
              </div>
              {
                (() => {
                  let e = `${window.location.origin}/?store=${safeStore.id}&action=redeem`;
                  return (
                    <div>
                      <div
                        style={{ background: `#F8FAFC`, padding: `20px`, borderRadius: `16px`, border: `2px dashed var(--c-primary)`, display: `inline-block`, marginBottom: `14px` }}
                      >
                        <QRCodeDisplay value={e} size={190} darkColor="#080018" lightColor="#F8FAFC" />
                        <div
                          style={{ marginTop: `10px`, fontWeight: 800, fontSize: `0.84rem`, letterSpacing: `0.05em`, color: `var(--text-main)` }}
                        >
                          ID: {safeStore.id}
                        </div>
                      </div>
                      <p style={{ fontSize: `0.78rem`, color: `var(--text-muted)`, lineHeight: 1.45, marginBottom: `14px` }}>
                        Exhibe este código QR en el mostrador o caja registradora. El cliente lo escanea desde su teléfono para registrar su visita, sellar su tarjeta y canjear sus recompensas.
                      </p>
                      <div style={{ display: `flex`, gap: `8px`, marginBottom: `14px` }}>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(e);
                            onNotify('¡Enlace de canje copiado al portapapeles!', 'success');
                          }}
                          className="btn btn-secondary"
                          style={{ flex: 1, padding: `8px`, fontSize: `0.78rem`, display: `flex`, alignItems: `center`, justifyContent: `center`, gap: `5px` }}
                        >
                          <Copy size={13} />
                          <span>Copiar Enlace</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => window.open(e, `_blank`)}
                          className="btn btn-secondary"
                          style={{ flex: 1, padding: `8px`, fontSize: `0.78rem`, display: `flex`, alignItems: `center`, justifyContent: `center`, gap: `5px` }}
                        >
                          <ExternalLink size={13} />
                          <span>Probar en Otra Pestaña</span>
                        </button>
                      </div>
                    </div>
                  );
                })()
              }
              <div style={{ display: `flex`, gap: `8px` }}>
                <button type="button" onClick={() => window.print()} className="btn btn-secondary" style={{ flex: 1 }}>
                  <Printer size={15} />
                  <span>Imprimir QR</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowStoreQrModal(false)}
                  className="btn btn-accent"
                  style={{ flex: 1 }}
                >
                  <span>Cerrar</span>
                </button>
              </div>
            </div>
          </div>
        )
      }
      {
        showPosCameraScanner && (
          <div className="modal-overlay" onClick={() => setShowPosCameraScanner(false)}>
            <div
              className="modal-dialog"
              onClick={e => e.stopPropagation()}
              style={{ padding: `24px`, borderRadius: `24px`, maxWidth: `440px`, background: `#FFFFFF`, maxHeight: `90vh`, overflowY: `auto` }}
            >
              <div style={{ display: `flex`, justifyContent: `space-between`, alignItems: `center`, marginBottom: `14px` }}>
                <div style={{ display: `flex`, alignItems: `center`, gap: `8px` }}>
                  <Camera size={18} color="var(--c-primary)" />
                  <h3 style={{ fontSize: `1.15rem`, fontWeight: 800 }}>Escanear QR del Cliente</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPosCameraScanner(false)}
                  style={{ background: `none`, border: `none`, color: `var(--text-muted)`, cursor: `pointer` }}
                >
                  <X size={18} />
                </button>
              </div>
              <p style={{ fontSize: `0.8rem`, color: `var(--text-muted)`, marginBottom: `14px`, lineHeight: 1.45 }}>
                Apunta la cámara del terminal al código QR en el teléfono del cliente o a su tarjeta física.
              </p>
              <QRCameraScanner
                onScanSuccess={handlePosClientQrScan}
                title="Apunta al QR del Cliente"
                subtitle="Enfoca la tarjeta o pantalla del socio"
                onNotify={onNotify}
              />
              <div style={{ marginTop: `16px`, textAlign: `center` }}>
                <button
                  type="button"
                  onClick={() => setShowPosCameraScanner(false)}
                  className="btn btn-secondary"
                  style={{ width: `100%`, padding: `10px` }}
                >
                  Cancelar
                </button>
              </div>
            </div>
          </div>
        )
      }
      {
        scannedClientForStamp && (() => {
          const clientCard = getClientStoreCard(scannedClientForStamp);
          const currentStamps = clientCard ? Number(clientCard.currentStamps || 0) : 0;
          const targetStamps = clientCard ? Number(clientCard.stampsTarget || safeStore.stampsTarget || 6) : Number(safeStore.stampsTarget || 6);
          return (
            <div className="modal-overlay" onClick={() => !isApprovingDirectStamp && setScannedClientForStamp(null)}>
              <div
                className="modal-dialog"
                onClick={(e) => e.stopPropagation()}
                style={{ padding: '24px', borderRadius: '24px', maxWidth: '420px', width: '92%', background: '#FFFFFF', maxHeight: '90vh', overflowY: 'auto' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Sparkles size={20} color="#059669" />
                    <h3 style={{ fontSize: '1.1rem', fontWeight: 900, margin: 0, color: '#1E293B' }}>
                      Aprobar Sello al Cliente
                    </h3>
                  </div>
                  <button
                    type="button"
                    disabled={isApprovingDirectStamp}
                    onClick={() => setScannedClientForStamp(null)}
                    style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
                  >
                    <X size={18} />
                  </button>
                </div>

                <div style={{
                  background: '#F8FAFC',
                  border: '1.5px solid #EDE2D5',
                  borderRadius: '16px',
                  padding: '16px',
                  marginBottom: '16px'
                }}>
                  <div style={{ fontSize: '1.05rem', fontWeight: 900, color: '#1C1917' }}>
                    {scannedClientForStamp.name}
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#64748B', marginTop: '3px', fontWeight: 600 }}>
                    Cédula: <strong>{scannedClientForStamp.docId || scannedClientForStamp.cedula || 'N/A'}</strong> • Tlf: {scannedClientForStamp.phone || 'N/A'}
                  </div>

                  <div style={{
                    marginTop: '12px',
                    background: '#FFFBEB',
                    border: '1.5px solid #FDE68A',
                    borderRadius: '12px',
                    padding: '10px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between'
                  }}>
                    <div>
                      <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#92400E', textTransform: 'uppercase' }}>
                        Sellos actuales en {safeStore.name}
                      </div>
                      <div style={{ fontSize: '1.25rem', fontWeight: 900, color: '#B45309' }}>
                        {currentStamps} de {targetStamps} sellos
                      </div>
                    </div>
                    <div style={{ fontSize: '0.82rem', fontWeight: 800, color: '#059669', background: '#DCFCE7', padding: '4px 10px', borderRadius: '999px' }}>
                      ➔ {currentStamps + 1} / {targetStamps}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <button
                    type="button"
                    disabled={isApprovingDirectStamp}
                    onClick={() => handleDirectApproveStampForClient(scannedClientForStamp)}
                    style={{
                      width: '100%',
                      padding: '13px 16px',
                      borderRadius: '14px',
                      background: 'linear-gradient(135deg, #059669 0%, #10B981 100%)',
                      color: '#FFFFFF',
                      border: 'none',
                      fontSize: '0.95rem',
                      fontWeight: 900,
                      cursor: isApprovingDirectStamp ? 'wait' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      boxShadow: '0 6px 18px rgba(5, 150, 105, 0.28)'
                    }}
                  >
                    <CheckCircle2 size={18} />
                    <span>{isApprovingDirectStamp ? 'Aprobando Sello...' : '✅ Aprobar +1 Sello Ahora'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isApprovingDirectStamp}
                    onClick={() => setScannedClientForStamp(null)}
                    className="btn btn-secondary"
                    style={{ width: '100%', padding: '10px', fontSize: '0.84rem', fontWeight: 700 }}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            </div>
          );
        })()
      }
      <StoreOnboardingModal
        isOpen={showStoreOnboarding}
        onClose={() => setShowStoreOnboarding(false)}
        storeName={safeStore.name}
        onConfigureCard={() => {
          setShowStoreOnboarding(false);
          setShowStoreProfileModal(true);
        }}
      />
      {
        showStoreProfileModal && currentStoreObj && (
          <StoreProfileModal
            isOpen={showStoreProfileModal}
            onClose={() => setShowStoreProfileModal(false)}
            store={currentStoreObj}
            stores={stores}
            setStores={setStores}
            config={config}
            onNotify={onNotify}
            initialTab="STAMPS"
            isMandatoryFirstTime={!isCardConfigured}
          />
        )
      }
      {
        promoToEnd && (
          <div
            className="modal-overlay"
            onClick={() => { if (!isEndingPromo) setPromoToEnd(null); }}
            style={{ position: `fixed`, inset: 0, backgroundColor: `rgba(15, 23, 42, 0.65)`, backdropFilter: `blur(4px)`, display: `flex`, alignItems: `center`, justifyContent: `center`, zIndex: 1e4, padding: `16px` }}
          >
            <div
              className="modal-dialog"
              onClick={e => e.stopPropagation()}
              style={{ padding: `24px`, borderRadius: `20px`, maxWidth: `480px`, width: `100%`, background: `#FFFFFF`, boxShadow: `0 25px 50px -12px rgba(0, 0, 0, 0.25)`, position: `relative`, border: `1px solid #F1F5F9` }}
            >
              <div style={{ display: `flex`, justifyContent: `space-between`, alignItems: `flex-start`, marginBottom: `14px` }}>
                <div style={{ display: `flex`, alignItems: `center`, gap: `10px` }}>
                  <div
                    style={{ width: `42px`, height: `42px`, borderRadius: `12px`, background: `#FEE2E2`, display: `flex`, alignItems: `center`, justifyContent: `center`, flexShrink: 0 }}
                  >
                    <AlertTriangle size={22} color="#DC2626" />
                  </div>
                  <div>
                    <h3 style={{ fontSize: `1.15rem`, fontWeight: 800, color: `#1E293B`, margin: 0, lineHeight: 1.25 }}>Finalizar Promoción</h3>
                    <span style={{ fontSize: `0.75rem`, color: `#64748B`, fontWeight: 600 }}>{currentStoreObj?.name || safeStore.name}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => { if (!isEndingPromo) setPromoToEnd(null); }}
                  disabled={isEndingPromo}
                  style={{ background: `#F1F5F9`, border: `none`, color: `#64748B`, cursor: isEndingPromo ? `not-allowed` : `pointer`, width: `32px`, height: `32px`, borderRadius: `50%`, display: `flex`, alignItems: `center`, justifyContent: `center` }}
                  title="Cerrar"
                >
                  <X size={16} />
                </button>
              </div>
              <div
                style={{ background: `#F8FAFC`, border: `1.5px solid #EDE2D5`, borderRadius: `14px`, padding: `14px 16px`, marginBottom: `16px` }}
              >
                <div style={{ display: `flex`, alignItems: `center`, gap: `6px`, marginBottom: `6px` }}>
                  <span
                    style={{ fontSize: `0.68rem`, fontWeight: 800, textTransform: `uppercase`, letterSpacing: `0.5px`, color: `#70092B`, background: `#F7EFE8`, padding: `2px 8px`, borderRadius: `6px` }}
                  >
                    Promoción a cerrar
                  </span>
                  {
                    promoToEnd.discountPercent && (
                      <span
                        style={{ fontSize: `0.68rem`, fontWeight: 800, color: `#B45309`, background: `#FEF3C7`, padding: `2px 8px`, borderRadius: `6px` }}
                      >
                        -{promoToEnd.discountPercent}%
                      </span>
                    )
                  }
                </div>
                <div style={{ fontSize: `0.98rem`, fontWeight: 800, color: `#1E293B`, lineHeight: 1.35, marginBottom: `4px` }}>{promoToEnd.title}</div>
                {
                  promoToEnd.description && (
                    <div style={{ fontSize: `0.8rem`, color: `#64748B`, lineHeight: 1.4, marginBottom: `6px` }}>{promoToEnd.description}</div>
                  )
                }
                <div style={{ fontSize: `0.74rem`, color: `#94A3B8`, display: `flex`, alignItems: `center`, gap: `8px` }}>
                  <span>
                    🎯
                    {promoToEnd.isUnlimited ? `Cupos ilimitados` : `${promoToEnd.remainingStock ?? promoToEnd.totalStock} cupos`}
                  </span>
                  {
                    promoToEnd.validityDate && (
                      <span>📅 Vence: {promoToEnd.validityDate}</span>
                    )
                  }
                </div>
              </div>
              <div
                style={{ background: `#FEF2F2`, border: `1px solid #FECDD3`, borderRadius: `12px`, padding: `12px 14px`, display: `flex`, alignItems: `flex-start`, gap: `10px`, marginBottom: `20px` }}
              >
                <AlertCircle size={18} color="#DC2626" style={{ flexShrink: 0, marginTop: `2px` }} />
                <div style={{ fontSize: `0.82rem`, color: `#991B1B`, lineHeight: 1.45 }}>
                  <strong>¿Confirmas finalizar esta promoción antes de tiempo?</strong>
                  <br />
                  Pasará de inmediato al
                  <strong>historial de promociones finalizadas</strong>
                  y
                  <strong>dejará de mostrarse a los clientes</strong>
                  en la web y en la app móvil.
                </div>
              </div>
              <div style={{ display: `flex`, alignItems: `center`, justifyContent: `flex-end`, gap: `10px` }}>
                <button
                  type="button"
                  onClick={() => setPromoToEnd(null)}
                  disabled={isEndingPromo}
                  className="btn btn-secondary"
                  style={{ padding: `10px 18px`, borderRadius: `10px`, fontWeight: 700, fontSize: `0.88rem`, border: `1.5px solid #CBD5E1`, color: `#475569`, background: `#FFFFFF`, cursor: isEndingPromo ? `not-allowed` : `pointer` }}
                >
                  Mantener activa
                </button>
                <button
                  type="button"
                  onClick={or}
                  disabled={isEndingPromo}
                  className="btn"
                  style={{ padding: `10px 20px`, borderRadius: `10px`, fontWeight: 800, fontSize: `0.88rem`, background: `#DC2626`, color: `#FFFFFF`, border: `none`, display: `inline-flex`, alignItems: `center`, gap: `8px`, boxShadow: `0 4px 12px rgba(220, 38, 38, 0.3)`, cursor: isEndingPromo ? `not-allowed` : `pointer` }}
                >
                  {
                    isEndingPromo ? (
                      <>
                        <Loader2 size={16} className="animate-spin" />
                        <span>Finalizando...</span>
                      </>
                    ) : (
                      <>
                        <span>⏹ Sí, finalizar</span>
                      </>
                    )
                  }
                </button>
              </div>
            </div>
          </div>
        )
      }
      {
        promoToResend && (
          <div
            className="modal-overlay"
            onClick={() => { if (!isSendingPromo) setPromoToResend(null); }}
            style={{ position: `fixed`, inset: 0, backgroundColor: `rgba(15, 23, 42, 0.65)`, backdropFilter: `blur(4px)`, display: `flex`, alignItems: `center`, justifyContent: `center`, zIndex: 1e4, padding: `16px` }}
          >
            <div
              className="modal-dialog"
              onClick={e => e.stopPropagation()}
              style={{ padding: `24px`, borderRadius: `20px`, maxWidth: `480px`, width: `100%`, background: `#FFFFFF`, boxShadow: `0 25px 50px -12px rgba(0, 0, 0, 0.25)`, position: `relative`, border: `1px solid #F1F5F9` }}
            >
              <div style={{ display: `flex`, justifyContent: `space-between`, alignItems: `flex-start`, marginBottom: `14px` }}>
                <div style={{ display: `flex`, alignItems: `center`, gap: `10px` }}>
                  <div
                    style={{ width: `42px`, height: `42px`, borderRadius: `12px`, background: `var(--c-secondary-soft, #F7EFE8)`, display: `flex`, alignItems: `center`, justifyContent: `center`, flexShrink: 0 }}
                  >
                    <BellRing size={22} color="var(--c-primary, #70092B)" />
                  </div>
                  <div>
                    <h3 style={{ fontSize: `1.15rem`, fontWeight: 800, color: `#1E293B`, margin: 0, lineHeight: 1.25 }}>Reenviar Notificación Push</h3>
                    <span style={{ fontSize: `0.75rem`, color: `#64748B`, fontWeight: 600 }}>Difusión a clientes fidelizados</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => { if (!isSendingPromo) setPromoToResend(null); }}
                  disabled={isSendingPromo}
                  style={{ background: `#F1F5F9`, border: `none`, color: `#64748B`, cursor: isSendingPromo ? `not-allowed` : `pointer`, width: `32px`, height: `32px`, borderRadius: `50%`, display: `flex`, alignItems: `center`, justifyContent: `center` }}
                  title="Cerrar"
                >
                  <X size={16} />
                </button>
              </div>
              <div
                style={{ background: `#F8FAFC`, border: `1.5px solid #EDE2D5`, borderRadius: `14px`, padding: `14px 16px`, marginBottom: `16px` }}
              >
                <div style={{ fontSize: `0.98rem`, fontWeight: 800, color: `#1E293B`, lineHeight: 1.35, marginBottom: `4px` }}>{promoToResend.title}</div>
                {
                  promoToResend.description && (
                    <div style={{ fontSize: `0.8rem`, color: `#64748B`, lineHeight: 1.4 }}>{promoToResend.description}</div>
                  )
                }
              </div>
              <div
                style={{ background: `#F8FAFC`, border: `1px solid #E2E8F0`, borderRadius: `12px`, padding: `12px 14px`, display: `flex`, alignItems: `flex-start`, gap: `10px`, marginBottom: `20px` }}
              >
                <Megaphone size={18} color="var(--c-primary, #70092B)" style={{ flexShrink: 0, marginTop: `2px` }} />
                <div style={{ fontSize: `0.82rem`, color: `#334155`, lineHeight: 1.45 }}>
                  Esta acción reenviará la alerta push a los dispositivos móviles y navegadores de tus clientes.
                  <div style={{ marginTop: `4px`, fontWeight: 700, color: `#0F172A` }}>Consumirá 1 envío de tu cupo mensual ({Kn + 1}/{Hn > 0 ? Hn : `∞`}).</div>
                </div>
              </div>
              <div style={{ display: `flex`, alignItems: `center`, justifyContent: `flex-end`, gap: `10px` }}>
                <button
                  type="button"
                  onClick={() => setPromoToResend(null)}
                  disabled={isSendingPromo}
                  className="btn btn-secondary"
                  style={{ padding: `10px 18px`, borderRadius: `10px`, fontWeight: 700, fontSize: `0.88rem`, border: `1.5px solid #CBD5E1`, color: `#475569`, background: `#FFFFFF`, cursor: isSendingPromo ? `not-allowed` : `pointer` }}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={Xn}
                  disabled={isSendingPromo}
                  className="btn"
                  style={{ padding: `10px 20px`, borderRadius: `10px`, fontWeight: 800, fontSize: `0.88rem`, background: `var(--c-primary, #70092B)`, color: `#FFFFFF`, border: `none`, display: `inline-flex`, alignItems: `center`, gap: `8px`, boxShadow: `0 4px 12px rgba(156, 56, 42, 0.3)`, cursor: isSendingPromo ? `not-allowed` : `pointer` }}
                >
                  {
                    isSendingPromo ? (
                      <>
                        <Loader2 size={16} className="animate-spin" />
                        <span>Reenviando...</span>
                      </>
                    ) : (
                      <>
                        <BellRing size={16} />
                        <span>Reenviar Push</span>
                      </>
                    )
                  }
                </button>
              </div>
            </div>
          </div>
        )
      }
      <style>
        {`
        .pos-terminal-container {
          display: flex;
          min-height: 100vh;
          min-height: 100dvh;
          background: #F9EEF2;
          font-family: var(--font-body);
          position: relative;
          color: var(--text-main);
          width: 100%;
          max-width: 100vw;
          overflow-x: clip;
          box-sizing: border-box;
          align-items: flex-start;
        }

        .pos-sidebar {
          width: 262px;
          min-width: 262px;
          background: linear-gradient(180deg, #430519 0%, #70092B 100%);
          color: #FFFFFF;
          border-right: 1px solid rgba(255, 255, 255, 0.08);
          display: flex;
          flex-direction: column;
          height: 100vh;
          height: 100dvh;
          min-height: 100vh;
          min-height: 100dvh;
          max-height: 100vh;
          max-height: 100dvh;
          position: sticky;
          top: 0;
          align-self: flex-start;
          z-index: 40;
          box-shadow: 4px 0 24px rgba(67, 5, 25, 0.22);
          box-sizing: border-box;
          overflow: hidden;
        }

        .pos-sidebar-close-btn {
          display: none;
          background: rgba(255, 255, 255, 0.14);
          border: 1px solid rgba(255, 255, 255, 0.22);
          border-radius: 10px;
          padding: 5px;
          cursor: pointer;
          color: #FFFFFF;
          align-items: center;
          justify-content: center;
          transition: all 0.15s ease;
        }

        .pos-sidebar-close-btn:hover {
          background: rgba(255, 255, 255, 0.25);
          color: #F5B700;
        }

        .pos-sidebar-header {
          padding: 14px 16px 12px;
          border-bottom: 1px solid rgba(255, 255, 255, 0.12);
          flex-shrink: 0;
          color: #FFFFFF;
        }

        .pos-sidebar-store-card {
          padding: 10px 12px;
          margin: 10px 12px 6px;
          background: rgba(255, 255, 255, 0.10);
          border-radius: 14px;
          border: 1px solid rgba(255, 255, 255, 0.16);
          flex-shrink: 0;
          color: #FFFFFF;
        }

        .pos-store-select {
          width: 100%;
          padding: 7px 10px;
          font-size: 0.78rem;
          font-weight: 700;
          color: #FFFFFF;
          background: rgba(0, 0, 0, 0.25);
          border: 1px solid rgba(255, 255, 255, 0.2);
          border-radius: 10px;
          outline: none;
          cursor: pointer;
        }

        .pos-sidebar-nav {
          display: flex;
          flex-direction: column;
          gap: 8px;
          padding: 14px 12px;
          flex: 1 1 auto;
          min-height: 0;
          overflow-y: auto;
          scrollbar-width: thin;
          scrollbar-color: #E2E8F0 transparent;
          -webkit-overflow-scrolling: touch;
        }

        .pos-sidebar-nav::-webkit-scrollbar {
          width: 3px;
        }
        .pos-sidebar-nav::-webkit-scrollbar-thumb {
          background: #CBD5E1;
          border-radius: 4px;
        }

        .pos-nav-btn {
          display: flex;
          align-items: center;
          justify-content: space-between;
          width: 100%;
          padding: 12px 16px;
          border-radius: 14px;
          border: none;
          background: transparent;
          color: rgba(255, 255, 255, 0.84);
          font-size: 0.84rem;
          font-weight: 600;
          cursor: pointer;
          transition: all 0.18s ease;
          text-align: left;
        }

        .pos-nav-btn:hover {
          background: rgba(255, 255, 255, 0.10);
          color: #FFFFFF;
          transform: translateX(3px);
        }

        .pos-nav-btn.is-active {
          background: #F5B700;
          color: #3B0416;
          font-weight: 800;
          box-shadow: 0 4px 14px rgba(245, 183, 0, 0.34);
          transform: translateX(3px);
        }

        .pos-nav-title {
          font-size: 0.84rem;
          font-weight: 600;
          color: inherit;
          line-height: 1.2;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          letter-spacing: -0.01em;
        }

        .pos-nav-btn.is-active .pos-nav-title {
          color: #3B0416;
          font-weight: 800;
        }

        .pos-nav-badge {
          font-size: 0.58rem;
          font-weight: 800;
          background: var(--c-primary);
          color: #FFFFFF;
          padding: 1px 5px;
          border-radius: 999px;
          flex-shrink: 0;
        }

        .pos-sidebar-footer {
          padding: 8px 10px 10px;
          border-top: 1px solid rgba(255, 255, 255, 0.12);
          display: flex;
          flex-direction: column;
          gap: 5px;
          background: rgba(0, 0, 0, 0.16);
          flex-shrink: 0;
          margin-top: auto;
        }

        .pos-bcv-card,
        .pos-rate-box {
          background: rgba(255, 255, 255, 0.10);
          border: 1px solid rgba(255, 255, 255, 0.14);
          border-radius: 10px;
          padding: 5px 8px;
        }

        .pos-rate-refresh-btn {
          background: transparent;
          border: none;
          color: var(--c-primary);
          cursor: pointer;
          padding: 2px;
          border-radius: 4px;
          display: flex;
          align-items: center;
          justify-content: center;
          transition: transform 0.2s;
        }

        .pos-rate-refresh-btn:hover {
          background: #FFFFFF;
          transform: rotate(45deg);
        }

        .pos-cashier-card {
          background: rgba(255, 255, 255, 0.10);
          border: 1px solid rgba(255, 255, 255, 0.14);
          border-radius: 10px;
          padding: 5px 8px;
          display: flex;
          align-items: center;
          justify-content: space-between;
        }

        .pos-cashier-avatar {
          width: 28px;
          height: 28px;
          border-radius: 50%;
          background: var(--c-primary);
          color: #FFFFFF;
          display: flex;
          align-items: center;
          justify-content: center;
          font-weight: 800;
          font-size: 0.70rem;
          flex-shrink: 0;
        }
          background: var(--c-primary);
          color: #FFFFFF;
          display: flex;
          align-items: center;
          justify-content: center;
          font-weight: 800;
          font-size: 0.82rem;
          flex-shrink: 0;
        }

        .spin-animation {
          animation: spinRate 1s linear infinite;
        }

        @keyframes spinRate {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }

        .pos-logout-btn {
          width: 32px;
          height: 32px;
          border-radius: 8px;
          border: 1px solid #FECDD3;
          background: #FFFFFF;
          color: var(--c-rose);
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: all 0.2s;
        }

        .pos-logout-btn:hover {
          background: #FFF1F2;
          transform: scale(1.04);
        }

        .pos-main-workspace {
          flex: 1;
          display: flex;
          flex-direction: column;
          min-width: 0;
          width: 100%;
          max-width: 100%;
          background: #F8FAFC;
          min-height: 100vh;
          overflow-x: hidden;
          box-sizing: border-box;
        }

        .pos-topbar {
          min-height: 64px;
          height: auto;
          background: rgba(249, 238, 242, 0.94);
          backdrop-filter: blur(18px);
          -webkit-backdrop-filter: blur(18px);
          border-bottom: 1px solid rgba(235, 216, 223, 0.95);
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 10px 28px;
          position: sticky;
          top: 0;
          z-index: 30;
          box-shadow: 0 2px 10px rgba(112, 9, 43, 0.04);
          width: 100%;
          box-sizing: border-box;
          gap: 12px;
        }

        .pos-workspace-content {
          padding: 24px 28px 48px;
          max-width: 1400px;
          width: 100%;
          margin: 0 auto;
          box-sizing: border-box;
          flex: 1;
          min-width: 0;
          overflow-x: hidden;
        }

        .pos-checkout-grid {
          display: grid;
          grid-template-columns: 430px 1fr;
          gap: 22px;
          align-items: start;
          width: 100%;
          min-width: 0;
        }

        .pos-mobile-menu-trigger {
          display: none;
          background: #F8FAFC;
          border: 1px solid var(--border-subtle);
          border-radius: 9px;
          padding: 7px;
          cursor: pointer;
          color: var(--text-main);
          align-items: center;
          justify-content: center;
          transition: all 0.15s ease;
          flex-shrink: 0;
        }

        .pos-mobile-menu-trigger:hover {
          background: #F1ECE6;
          color: var(--c-primary);
        }

        .pos-pulse-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: #16A34A;
          display: inline-block;
          animation: posPulse 2s infinite;
        }

        @keyframes posPulse {
          0% { box-shadow: 0 0 0 0 rgba(22, 163, 74, 0.45); }
          70% { box-shadow: 0 0 0 6px rgba(22, 163, 74, 0); }
          100% { box-shadow: 0 0 0 0 rgba(22, 163, 74, 0); }
        }

        @keyframes posFadeInBackdrop {
          from { opacity: 0; }
          to { opacity: 1; }
        }

        @media (max-width: 1120px) {
          .pos-checkout-grid {
            grid-template-columns: 100%;
            gap: 16px;
          }
        }

        @media (min-width: 921px) {
          .pos-sidebar {
            position: fixed !important;
            top: 0 !important;
            left: 0 !important;
            bottom: 0 !important;
            height: 100vh !important;
            height: 100dvh !important;
            width: 262px !important;
            z-index: 40;
          }
          .pos-main-workspace {
            margin-left: 262px;
            width: calc(100% - 262px);
          }
        }

        @media (max-width: 920px) {
          .pos-sidebar {
            position: fixed !important;
            left: -320px;
            top: 0 !important;
            bottom: 0 !important;
            width: 285px !important;
            min-width: 0 !important;
            max-width: 86vw !important;
            height: 100% !important;
            height: 100vh !important;
            height: 100dvh !important;
            min-height: 100% !important;
            min-height: 100vh !important;
            min-height: 100dvh !important;
            max-height: 100% !important;
            max-height: 100vh !important;
            max-height: 100dvh !important;
            display: flex !important;
            flex-direction: column !important;
            overflow: hidden !important;
            background: linear-gradient(180deg, #430519 0%, #70092B 100%) !important;
            transition: left 0.28s cubic-bezier(0.16, 1, 0.3, 1);
            z-index: 1000;
            box-shadow: 8px 0 32px rgba(0,0,0,0.20);
            overscroll-behavior: contain;
          }
          .pos-sidebar.is-open {
            left: 0 !important;
          }
          .pos-sidebar-nav {
            flex: 1 1 auto !important;
            min-height: 0 !important;
            overflow-y: auto !important;
            -webkit-overflow-scrolling: touch !important;
          }
          .pos-sidebar-footer {
            margin-top: auto !important;
            flex-shrink: 0 !important;
            background: linear-gradient(180deg, #430519 0%, #70092B 100%) !important;
          }
          .pos-sidebar-backdrop {
            position: fixed;
            inset: 0;
            background: rgba(15, 23, 42, 0.52);
            backdrop-filter: blur(4px);
            -webkit-backdrop-filter: blur(4px);
            z-index: 999;
            animation: posFadeInBackdrop 0.2s ease-out;
          }
          .pos-sidebar-close-btn {
            display: inline-flex !important;
          }
          .pos-mobile-menu-trigger {
            display: inline-flex;
          }
          .pos-topbar {
            padding: 8px 12px;
            min-height: 54px;
            gap: 6px;
          }
          .pos-workspace-content {
            padding: 12px 10px 80px;
          }
          .pos-btn-text {
            display: none !important;
          }
        }

        @media (max-width: 640px) {
          .pos-workspace-content {
            padding: 10px 8px 90px;
          }
          .glass-panel {
            padding: 14px 12px !important;
            border-radius: 16px !important;
          }
          .pos-topbar-title {
            font-size: 1.05rem !important;
          }
          .pos-action-btn {
            padding: 6px 8px !important;
          }
          .custom-table-container {
            margin: 0 -2px;
            border-radius: 10px;
          }
        }

        /* Promo Tables - Sin scroll horizontal y responsivo */
        .promo-table-wrapper {
          width: 100% !important;
          overflow-x: hidden !important;
          background: #FFFFFF;
          border-radius: 14px;
          border: 1.5px solid #EDE2D5;
          box-shadow: 0 1px 4px rgba(0,0,0,0.03);
          margin-bottom: 16px;
          box-sizing: border-box;
        }
        .promo-custom-table {
          width: 100% !important;
          border-collapse: collapse;
          table-layout: auto;
        }
        .promo-custom-table tr:hover td {
          background: #F8FAFC !important;
        }
        @media (max-width: 768px) {
          .promo-custom-table thead {
            display: none !important;
          }
          .promo-custom-table,
          .promo-custom-table tbody,
          .promo-custom-table tr,
          .promo-custom-table td {
            display: block !important;
            width: 100% !important;
            box-sizing: border-box !important;
          }
          .promo-custom-table tr {
            padding: 14px 12px !important;
            border-bottom: 2px solid #EDE2D5 !important;
          }
          .promo-custom-table td {
            padding: 4px 0 !important;
            border-bottom: none !important;
          }
          .promo-custom-table td.promo-actions-cell {
            padding-top: 10px !important;
            border-top: 1px dashed #EDE2D5 !important;
            margin-top: 6px !important;
            display: flex !important;
            justify-content: flex-end !important;
          }
        }
      `}
      </style>
      {
        showPrintStandModal && (
          <StoreQrPrintStand store={safeStore} config={config} isModal onClose={() => setShowPrintStandModal(false)} />
        )
      }
    </div>
  );
}
