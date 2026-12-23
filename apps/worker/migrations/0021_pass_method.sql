-- How a Stripe payment was made ('card', 'promptpay'...), so the receipt and history name the right method. Null on older rows.
ALTER TABLE `pass` ADD `method` text;
