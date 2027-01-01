// Shared Type Definitions — Frontend (đồng bộ với Backend API)

export interface User {
  id: number;
  name: string;
  email: string;
  phone?: string;
  address?: string;
  role: 'admin' | 'customer';
  tier_name?: string;
  discount_percent?: number;
  total_spent?: number;
  points?: number;
  avatar_url?: string;
  avatar?: string;
  created_at?: string;
}

export interface CartItem {
  cartItemId?: string; // Made optional since addToCart constructs it if not present
  id: number;
  name: string;
  name_vi?: string;
  name_en?: string;
  price: number;
  quantity: number;
  size_id: number;
  color_id: number;
  size_name?: string;
  color_name?: string;
  color_name_vi?: string;
  color_name_en?: string;
  image_url?: string;
  variant_id?: number;
  stock?: number;
  category_id?: number;
  color?: string;
  color_image?: string;
  size?: string;
  [key: string]: unknown;
}

type MessageRole = 'user' | 'ai';

export interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: string;
}
