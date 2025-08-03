import Stripe from 'stripe';
import Order from '../modals/order.js';
import 'dotenv/config.js';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

// Helper: Normalize items
const normalizeOrderItems = (items) => {
    if (!items || !Array.isArray(items) || items.length === 0) {
        throw new Error('Invalid or empty items array');
    }

    return items.map(({ item, name, price, imageUrl, quantity }) => {
        const base = item || {};
        const normalizedQuantity = Number(quantity);
        if (normalizedQuantity <= 0) throw new Error('Invalid item quantity');

        return {
            item: {
                name: base.name || name || 'Unknown',
                price: Number(base.price ?? price) || 0,
                imageUrl: base.imageUrl || imageUrl || ''
            },
            quantity: normalizedQuantity
        };
    });
};

// Create Order
export const createOrder = async (req, res) => {
    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    try {
        const {
            firstName, lastName, phone, email,
            address, city, zipCode,
            paymentMethod, subtotal, tax, total,
            items
        } = req.body;

        console.log('Received order data:', req.body);

        if (!items || items.length === 0) {
            return res.status(400).json({ message: 'Order must include items' });
        }
        if (typeof total !== 'number' || total <= 0) {
            return res.status(400).json({ message: 'Invalid total amount' });
        }

        const orderItems = normalizeOrderItems(items);
        const shippingCost = 0;

        const baseOrderData = {
            user: req.user._id,
            firstName, lastName, phone, email,
            address, city, zipCode,
            paymentMethod, subtotal, tax, total,
            shipping: shippingCost,
            items: orderItems
        };

        if (paymentMethod === 'online') {
            const frontendUrl = process.env.FRONTEND_URL;

            if (!frontendUrl || !/^https?:\/\//.test(frontendUrl)) {
                throw new Error('Invalid FRONTEND_URL. It must start with http:// or https://');
            }

            const session = await stripe.checkout.sessions.create({
                payment_method_types: ['card'],
                mode: 'payment',
                line_items: orderItems.map(o => ({
                    price_data: {
                        currency: 'inr',
                        product_data: { name: o.item.name },
                        unit_amount: Math.round(o.item.price * 100)
                    },
                    quantity: o.quantity
                })),
                customer_email: email,
                success_url: `${frontendUrl}/myorder/verify?success=true&session_id={CHECKOUT_SESSION_ID}`,
                cancel_url: `${frontendUrl}/checkout?payment_status=cancel`,
                metadata: { firstName, lastName, email, phone }
            });

            const newOrder = new Order({
                ...baseOrderData,
                paymentIntentId: session.payment_intent || null,
                sessionId: session.id,
                paymentStatus: 'pending'
            });

            await newOrder.save();
            return res.status(201).json({ order: newOrder, checkoutUrl: session.url });
        }

        // COD order
        const newOrder = new Order({
            ...baseOrderData,
            paymentStatus: 'succeeded'
        });

        await newOrder.save();
        res.status(201).json({ order: newOrder, checkoutUrl: null });

    } catch (error) {
        console.error('createOrder error:', error);
        res.status(500).json({ message: error.message || 'Server Error' });
    }
};

// Confirm Payment
export const confirmPayment = async (req, res) => {
    try {
        const { session_id } = req.query;
        if (!session_id) return res.status(400).json({ message: 'session_id required' });

        const session = await stripe.checkout.sessions.retrieve(session_id);
        if (session.payment_status === 'paid') {
            const order = await Order.findOneAndUpdate(
                { sessionId: session_id },
                { paymentStatus: 'succeeded' },
                { new: true }
            );
            if (!order) return res.status(404).json({ message: 'Order not found' });
            return res.json(order);
        }

        return res.status(400).json({ message: 'Payment not completed' });
    } catch (err) {
        console.error('confirmPayment error:', err);
        res.status(500).json({ message: err.message || 'Server Error' });
    }
};

// Get Orders (User-specific)
export const getOrders = async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ message: 'Authentication required' });
        }

        const filter = { user: req.user._id };
        const rawOrders = await Order.find(filter).sort({ createdAt: -1 }).lean();

        const formatted = rawOrders.map(o => ({
            ...o,
            items: o.items.map(i => ({
                _id: i._id,
                item: i.item,
                quantity: i.quantity
            })),
            createdAt: o.createdAt,
            paymentStatus: o.paymentStatus
        }));

        res.json(formatted);
    } catch (error) {
        console.error('getOrders error:', error);
        res.status(500).json({ message: error.message || 'Server Error' });
    }
};

// Get All Orders (Admin)
export const getAllOrders = async (req, res) => {
    try {
        if (!req.user || req.user.role !== 'admin') {
            return res.status(403).json({ message: 'Forbidden' });
        }

        const raw = await Order.find({}).sort({ createdAt: -1 }).lean();

        const formatted = raw.map(o => ({
            _id: o._id,
            user: o.user,
            firstName: o.firstName,
            lastName: o.lastName,
            email: o.email,
            phone: o.phone,
            address: o.address ?? '',
            city: o.city ?? '',
            zipCode: o.zipCode ?? '',
            paymentMethod: o.paymentMethod,
            paymentStatus: o.paymentStatus,
            status: o.status,
            createdAt: o.createdAt,
            items: o.items.map(i => ({
                _id: i._id,
                item: i.item,
                quantity: i.quantity
            }))
        }));

        res.json(formatted);
    } catch (error) {
        console.error('getAllOrders error:', error);
        res.status(500).json({ message: error.message || 'Server Error' });
    }
};

// Update Any Order (Admin only)
export const updateAnyOrder = async (req, res) => {
    try {
        if (!req.user || req.user.role !== 'admin') {
            return res.status(403).json({ message: 'Forbidden' });
        }

        const updated = await Order.findByIdAndUpdate(
            req.params.id,
            req.body,
            { new: true, runValidators: true }
        );

        if (!updated) {
            return res.status(404).json({ message: 'Order not found' });
        }

        res.json(updated);
    } catch (error) {
        console.error('updateAnyOrder error:', error);
        res.status(500).json({ message: error.message || 'Server Error' });
    }
};

// Get Order By ID (User)
export const getOrderById = async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ message: 'Authentication required' });
        }

        const order = await Order.findById(req.params.id);
        if (!order) return res.status(404).json({ message: 'Order not found' });

        if (!order.user.equals(req.user._id)) {
            return res.status(403).json({ message: 'Access denied' });
        }

        if (req.query.email && order.email !== req.query.email) {
            return res.status(403).json({ message: 'Access denied' });
        }

        res.json(order);
    } catch (error) {
        console.error('getOrderById error:', error);
        res.status(500).json({ message: error.message || 'Server Error' });
    }
};

// Update Order (User)
export const updateOrder = async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ message: 'Authentication required' });
        }

        const order = await Order.findById(req.params.id);
        if (!order) return res.status(404).json({ message: 'Order not found' });

        if (!order.user.equals(req.user._id)) {
            return res.status(403).json({ message: 'Access denied' });
        }

        if (req.body.email && order.email !== req.body.email) {
            return res.status(403).json({ message: 'Access denied' });
        }

        const updated = await Order.findByIdAndUpdate(req.params.id, req.body, { new: true });
        res.json(updated);
    } catch (error) {
        console.error('updateOrder error:', error);
        res.status(500).json({ message: error.message || 'Server Error' });
    }
};
