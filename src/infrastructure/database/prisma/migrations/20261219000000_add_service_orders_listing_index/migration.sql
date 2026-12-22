-- CreateIndex
CREATE INDEX "service_orders_status_created_at_idx" ON "service_orders"("status", "created_at");
