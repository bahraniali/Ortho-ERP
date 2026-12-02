-- Telefonchy's «ringing» event (decisions/0142) shows the desk's caller card like a caller-ID device
-- does, but it comes from no device, and its numbers arrive masked («912****975»).
ALTER TABLE incoming_calls MODIFY device_id INT UNSIGNED NULL;
