import { Router } from 'express';
import type { HotelController } from '../controllers/hotel.controller';

export function createHotelRoutes(controller: HotelController): Router {
  const router = Router();
  router.get('/api/hotels', controller.listHotels);
  return router;
}
